import {t} from "../site-language"
import {EditorFeature, type DocumentListenerMap} from "."
import {UndoManager, type Transaction} from "yjs"
import {
  canonicalMarkName,
  excludedMarkNames,
  emptyRubyState,
  fontFamilyOptions,
  fontSizeOptions,
  hasStandardMarkShortcut,
  isMarkElement,
  isMarkAttributeName,
  isStyleMarkName,
  isStyleMarkSpan,
  isWidgetMarkName,
  markAttributeNames,
  markAttributeOptionsFor,
  markNames,
  decorationLineFromShorthand,
  hasTextStyleMark,
  textStyleMarks,
  textStyleMarkRules,
  textStyleMarkValue,
  mergedMarkGroupFor,
  primaryMarkOptions,
  styleMarkNames,
  widgetMarkNames,
  type MarkAttributeValues,
  type MarkName,
  type TextStyleMark,
  type RubyComponentState,
  type RubyState,
  type StyleMarkName,
  type StyleMarkValues,
  type WidgetMarkName,
} from "../marks"
import {$, authoredClassValue, cloneRangeContents, nodesInRange, cloneWithoutEditorMarkers, focusedWidgetHost, isContentfulWidget, modifierKeyDown, atomicEditingContainer, isAtomicEditingElement, isOutOfFlow, isParagraphContent, pathFromNode, selectionIsBackward, textOffsetIn, textPointAtOffset, uiMotionDisabled, widgetHostForShadowInteraction} from "../utility"
import {clearPresentationState, setPresentationState} from "../presentation-state.js"
import {SVG_NAMESPACE} from "../graphic"
import {parseInlineStyle} from "../inline-style-declarations"
import {isAuthoredMutation} from "../editor-artifacts"
import {popupContentAncestor, popupContentForToggle, popupDisplayToggle, popupElementRole} from "../element-names"
import {isSectionElement} from "../sections"
import {collectReferences, parseReference} from "../document-viewer.js"
import {attachmentDownloadBlob, attachmentWarningBytes, isLinkEdit, isLinkKind, linkKindFromAttributes, normalizeLinkHref, type AttachmentMediaPreview, type AttachmentSelectionState, type AttachmentSource, type InputLinkKind, type LinkEdit, type LinkKind, type LinkSelectionState} from "../links"
import {attachmentConfirmationEvent} from "../editor-bridge"
import {fontStylesheetFamily, fontFamilies, fontWithFallback, syncFontResources} from "../fonts"
import {mergeEmbeddedFonts} from "../local-fonts"
import {mathFontOptions} from "../math-fonts"
import {parseWidgetMarks} from "../schema"
import {slideLayoutRole} from "../document-layout"
import ianaTLDList from "../iana-tlds.txt?raw"

// Refresh this offline snapshot from https://data.iana.org/TLD/tlds-alpha-by-domain.txt.
const ianaTLDs = new Set(ianaTLDList.trimEnd().split(/\r?\n/).slice(1))
// Bounded domain labels, with separate email matching to avoid linking just its domain.
const automaticLinkDomain = String.raw`(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})(?![\p{L}\p{M}\p{N}_@-]|\.+[\p{L}\p{M}\p{N}_-])`
const automaticLinkEmailLocal = "[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*"
const automaticLinkPattern = new RegExp(
  String.raw`(?<![\p{L}\p{N}_@./:-])(?:https?:\/\/[^\s<>"'\x60]+|(?<email>(?<![a-z0-9!#$%&'*+/=?^_\x60{|}~.-])(?=[^@\s]{1,64}@)${automaticLinkEmailLocal}@${automaticLinkDomain})|${automaticLinkDomain}(?::\d{1,5})?(?!\d|:\d)(?:[/?#][^\s<>"'\x60]*)?)`, "giu")

export type MarkState = {
  /** Whether the current selection contains editable text or an editable caret. */
  canMark: boolean
  svgText?: boolean
  spatialSelection?: string
  /** Marks found in the range, or effective for the next input at a caret. */
  marks: MarkName[]
  popupActive?: boolean
  /** Marks a containing widget allows; absent when all marks are allowed. */
  allowedMarks?: MarkName[]
  widgetMarks?: WidgetMarkName[]
}

type TextSlice = {
  node: Text
  start: number
  end: number
}

type MarkSelection = {
  selection: Selection
  range: Range
  block: Element
  start: number
  end: number
  backwards: boolean
  text: TextSlice[]
  split?: boolean
}

type MarkCaret = {
  selection: Selection
  range: Range
  block: Element
}

type SpatialMarkRun = {container: Element, nodes: ChildNode[], text: Text[]}

type StoredSelection = {
  anchorNode: Node
  anchorOffset: number
  focusNode: Node
  focusOffset: number
}

const attachmentInteractive = "a, button, input, select, textarea, label, audio[controls], video[controls], [tabindex], [contenteditable='false']"
const attachmentDraftAttribute = "data-ww-attachment"
const attachmentMark = `a[href][download], a[${attachmentDraftAttribute}]`

const svgStyleNames = ["font-weight", "font-style", "text-decoration-line", "font-family", "font-size", "fill", "background-color"]

/** Inline formatting derived from the live DOM, with transient caret marks for typing. */
export class MarkFeature extends EditorFeature {
  protected handlesCapturedElementInteractions = true
  /** SVG text uses its own inline vocabulary, while sharing mark commands and caret storage. */
  private svgTextRoot(node: Node | null): Element | null {
    let element = node instanceof Element ? node : node?.parentElement
    let root: Element | null = null
    while(element) {
      if(element.localName.includes("-") || element.hasAttribute("is") || element.getAttribute("contenteditable") === "false") return null
      if(!root) {
        if(element.namespaceURI !== SVG_NAMESPACE || !["text", "tspan", "textPath", "a"].includes(element.localName)) return null
        if(element.localName === "text") root = element
      }
      element = element.parentElement
    }
    return root?.isConnected ? root : null
  }

  get isSVGTextSelection() {
    const selection = document.getSelection()
    const range = this.editor.features.graphic.textEditingRange
    const root = this.svgTextRoot(range?.startContainer ?? selection?.anchorNode ?? null)
    return !!root && root === this.svgTextRoot(range?.endContainer ?? selection?.focusNode ?? null)
  }

  private svgContext(): MarkSelection | null {
    const selection = document.getSelection()
    // A focused label proxy can leave no native document range; its saved SVG
    // range remains authoritative for this input event.
    if(!selection || !this.isSVGTextSelection) return null
    const range = (this.editor.features.graphic.textEditingRange ?? selection.getRangeAt(0)).cloneRange()
    const block = this.svgTextRoot(range.startContainer)!
    const start = this.textOffset(block, range.startContainer, range.startOffset)
    const end = this.textOffset(block, range.endContainer, range.endOffset)
    if(start === null || end === null) return null
    if(Array.from(block.querySelectorAll("*")).some(element => range.intersectsNode(element) && !this.svgTextRoot(element))) return null
    const text = this.selectedText(range, block).filter(({node}) => this.svgTextRoot(node) === block)
    return {selection, range, block, start, end, backwards: selectionIsBackward(selection), text}
  }

  private writeSVGStyle(element: Element, property: string, value: string) {
    const style = parseInlineStyle(element)
    if(value) style.setProperty(property, value)
    else style.removeProperty(property)
    if(style.cssText) element.setAttribute("style", style.cssText)
    else element.removeAttribute("style")
  }

  private svgProperty(element: Element, property: string) {
    const style = parseInlineStyle(element)
    let value = style.getPropertyValue(property) || element.getAttribute(property) || ""
    if(property === "text-decoration-line" && !value) {
      value = decorationLineFromShorthand(style.getPropertyValue("text-decoration") || element.getAttribute("text-decoration") || "")
    }
    if(property === "font-size" && /^\d+(?:\.\d+)?$/.test(value)) value += "px"
    return value
  }

  private svgValues(node: Node) {
    const values: Record<string, string> = {}
    let link: Element | null = null
    for(let element = node instanceof Element ? node : node.parentElement; element?.namespaceURI === SVG_NAMESPACE; element = element.parentElement) {
      for(const property of svgStyleNames) {
        const value = this.svgProperty(element, property)
        if(value && !(property in values)) values[property] = value
      }
      if(!link && element.localName === "a") link = element
    }
    const marks = new Set<MarkName>(textStyleMarks.filter(mark => hasTextStyleMark(values[textStyleMarkRules[mark].property] ?? "", mark)))
    if(link) marks.add("a")
    const styles = Object.fromEntries(styleMarkNames.flatMap(property => {
      const value = values[property === "color" ? "fill" : property]
      return value ? [[property, value]] : []
    })) as StyleMarkValues
    const attributes: MarkAttributeValues = link ? {a: Object.fromEntries(markAttributeOptionsFor("a").filter(({name}) => !["download", "data-reference", "data-reference-locator"].includes(name) || link!.hasAttribute(name)).map(({name}) => [name, link!.getAttribute(name) ?? (name === "href" ? link!.getAttributeNS("http://www.w3.org/1999/xlink", "href") : null) ?? ""]))} : {}
    return {marks, styles, attributes, link, values}
  }

  private svgState(context: MarkSelection) {
    this.clearStoredMarksIfSelectionChanged()
    const samples = context.range.collapsed ? [this.svgValues(context.range.startContainer)] : context.text.map(({node}) => this.svgValues(node))
    const first = samples[0]
    const marks = context.range.collapsed && this.storedMarks !== null ? [...this.storedMarks]
      : markNames.filter(mark => samples.length && samples.every(sample => sample.marks.has(mark)))
    const styles = context.range.collapsed && this.storedStyles !== null ? {...this.storedStyles}
      : Object.fromEntries(styleMarkNames.flatMap(property => first?.styles[property] && samples.every(sample => sample.styles[property] === first.styles[property]) ? [[property, first.styles[property]]] : []))
    const attributes = context.range.collapsed && this.storedAttributes !== null ? this.cloneAttributeValues(this.storedAttributes)
      : marks.includes("a") ? {a: Object.fromEntries(markAttributeOptionsFor("a").filter(({name}) => name !== "download" || samples.every(sample => sample.attributes.a?.download !== undefined)).map(({name}) => [name, first?.attributes.a?.[name] && samples.every(sample => sample.attributes.a?.[name] === first.attributes.a?.[name]) ? first.attributes.a[name] : ""]))} : {}
    return {canMark: true, svgText: true, marks, styles, attributes}
  }

  /** Move a property's declaration down one level without splitting positioned elements. */
  private pushSVGStyle(element: Element, property: string) {
    const value = this.svgProperty(element, property)
    if(!value) return
    for(const child of Array.from(element.childNodes)) {
      let target: Element
      if(child instanceof Text) {
        if(!child.length) continue
        target = document.createElementNS(SVG_NAMESPACE, "tspan")
        child.before(target)
        target.append(child)
      }
      else if(child instanceof Element && this.svgTextRoot(child)) target = child
      else continue
      if(!this.svgProperty(target, property)) this.writeSVGStyle(target, property, value)
    }
    this.writeSVGStyle(element, property, "")
    element.removeAttribute(property)
    if(property === "text-decoration-line") element.removeAttribute("text-decoration")
  }

  private stripSVGStyles(node: Text, root: Element, properties: string[]) {
    for(const property of properties) {
      let parent = node.parentElement
      const ancestors: Element[] = []
      while(parent && root.contains(parent)) { ancestors.unshift(parent); parent = parent.parentElement }
      for(const ancestor of ancestors) this.pushSVGStyle(ancestor, property)
      // Pushing a text parent's declaration creates a final run wrapper.
      const wrapper = node.parentElement!
      this.writeSVGStyle(wrapper, property, "")
      wrapper.removeAttribute(property)
      if(property === "text-decoration-line") wrapper.removeAttribute("text-decoration")
    }
  }

  /** Distribute an SVG link across its text runs, keeping positioned descendants intact. */
  private isolateSVGLink(node: Text) {
    const link = this.svgValues(node).link
    if(!link || !this.svgTextRoot(link)) return null
    if(link.childNodes.length === 1 && link.firstChild === node) return link
    const walker = document.createTreeWalker(link, NodeFilter.SHOW_TEXT)
    const texts: Text[] = []
    while(walker.nextNode()) if(this.svgTextRoot(walker.currentNode)) texts.push(walker.currentNode as Text)
    const attributes = markAttributeOptionsFor("a").map(({name}) => name)
    const shell = document.createElementNS(SVG_NAMESPACE, "tspan")
    for(const attribute of Array.from(link.attributes)) if(!attributes.includes(attribute.name) && attribute.name !== "xlink:href") shell.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
    shell.append(...Array.from(link.childNodes))
    link.replaceWith(shell)
    for(const text of texts) {
      const wrapper = document.createElementNS(SVG_NAMESPACE, "a")
      for(const name of attributes) if(link.hasAttribute(name)) wrapper.setAttribute(name, link.getAttribute(name)!)
      const href = link.getAttributeNS("http://www.w3.org/1999/xlink", "href")
      if(href && !wrapper.hasAttribute("href")) wrapper.setAttribute("href", href)
      text.before(wrapper)
      wrapper.append(text)
    }
    return node.parentElement!
  }

  private editSVG(context: MarkSelection, styles: Record<string, string> | ((values: Record<string, string>) => Record<string, string>), link?: Record<string, string> | null) {
    if(context.range.collapsed) return false
    for(const slice of [...context.text].reverse()) {
      let node = slice.node
      const current = this.svgValues(node).values
      const requested = typeof styles === "function" ? styles(current) : styles
      const changes = Object.fromEntries(Object.entries(requested).filter(([property, value]) => (current[property] ?? "") !== value))
      if(!Object.keys(changes).length && link === undefined) continue
      if(slice.end < node.length) node.splitText(slice.end)
      if(slice.start) node = node.splitText(slice.start)
      this.stripSVGStyles(node, context.block, Object.keys(changes))
      if(link !== undefined) {
        const previous = this.isolateSVGLink(node)
        if(previous) {
          for(const {name} of markAttributeOptionsFor("a")) previous.removeAttribute(name)
          previous.removeAttributeNS("http://www.w3.org/1999/xlink", "href")
          const replacement = document.createElementNS(SVG_NAMESPACE, "tspan")
          for(const attribute of Array.from(previous.attributes)) replacement.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
          replacement.append(...Array.from(previous.childNodes))
          previous.replaceWith(replacement)
        }
      }
      if(Object.values(changes).some(Boolean)) {
        const span = document.createElementNS(SVG_NAMESPACE, "tspan")
        for(const [property, value] of Object.entries(changes)) if(value) this.writeSVGStyle(span, property, value)
        node.before(span)
        span.append(node)
      }
      if(link) {
        const anchor = document.createElementNS(SVG_NAMESPACE, "a")
        for(const [name, value] of Object.entries(link)) if(value || name === "download") anchor.setAttribute(name, value)
        node.before(anchor)
        anchor.append(node)
      }
    }
    for(const element of Array.from(context.block.querySelectorAll("tspan")).reverse()) {
      if(Array.from(element.attributes).every(attribute => attribute.name === "class" && attribute.value.split(/\s+/).every(name => name.startsWith("◆")))) element.replaceWith(...Array.from(element.childNodes))
    }
    this.restoreSelection(context)
    this.editor.postMarkState()
    return context.text.length > 0
  }

  private setSVGMark(context: MarkSelection, mark: MarkName, enabled?: boolean) {
    if(mark !== "a" && !textStyleMarks.includes(mark as TextStyleMark)) return false
    const state = this.svgState(context)
    const next = enabled ?? !state.marks.includes(mark)
    if(context.range.collapsed) {
      const marks = new Set(state.marks)
      if(next) marks.add(mark)
      else marks.delete(mark)
      this.storeMarks(marks, context.selection)
      if(mark === "a" && !next) this.storeAttributes({}, context.selection)
      this.editor.postMarkState()
      return true
    }
    if(mark === "a") return this.editSVG(context, {}, next ? state.attributes.a ?? {} : null)
    const styleMark = mark as TextStyleMark
    const {property} = textStyleMarkRules[styleMark]
    return this.editSVG(context, values => ({[property]: textStyleMarkValue(values[property] ?? "", styleMark, next)}))
  }

  private selectedSVGTextRoots() {
    const selection = document.getSelection()
    if(!selection?.rangeCount || selection.isCollapsed) return []
    const range = selection.getRangeAt(0)
    return Array.from(document.body.querySelectorAll("svg text")).filter(element => this.svgTextRoot(element) === element && range.intersectsNode(element))
  }

  private clearSelectedSVGText(roots: Element[]) {
    const selection = document.getSelection()!
    const original = selection.getRangeAt(0).cloneRange()
    const backwards = selectionIsBackward(selection)
    let changed = false
    try {
      for(const root of roots) {
        const range = document.createRange()
        range.selectNodeContents(root)
        if(original.compareBoundaryPoints(Range.START_TO_START, range) > 0) range.setStart(original.startContainer, original.startOffset)
        if(original.compareBoundaryPoints(Range.END_TO_END, range) < 0) range.setEnd(original.endContainer, original.endOffset)
        if(range.collapsed) continue
        selection.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset)
        const context = this.svgContext()
        if(context) changed = this.clearSVG(context) || changed
      }
    }
    finally {
      selection.setBaseAndExtent(backwards ? original.endContainer : original.startContainer, backwards ? original.endOffset : original.startOffset,
        backwards ? original.startContainer : original.endContainer, backwards ? original.startOffset : original.endOffset)
    }
    return changed
  }

  private clearSVG(context: MarkSelection) {
    if(context.range.collapsed) {
      this.storeMarks(new Set(), context.selection)
      this.storeStyles({}, context.selection)
      this.storeAttributes({}, context.selection)
      this.editor.postMarkState()
      return true
    }
    return this.editSVG(context, Object.fromEntries(svgStyleNames.map(property => [property, ""])), null)
  }

  handleSVGTextInput(event: InputEvent) {
    const context = this.svgContext()
    if(context) this.handleSVGInput(event, context)
  }

  private handleSVGInput(event: InputEvent, context: MarkSelection) {
    if(event.defaultPrevented) return
    if(["deleteContentBackward", "deleteContentForward"].includes(event.inputType)) {
      event.preventDefault()
      const {range, block} = context
      if(range.collapsed) {
        const offset = context.start
        const backwards = event.inputType === "deleteContentBackward"
        const content = block.textContent ?? ""
        const length = backwards ? [...content.slice(0, offset)].at(-1)?.length ?? 0 : [...content.slice(offset)][0]?.length ?? 0
        range.setStart(...this.textPoint(block, backwards ? offset - length : offset))
        range.setEnd(...this.textPoint(block, backwards ? offset : offset + length))
      }
      range.deleteContents()
      context.selection.removeAllRanges()
      context.selection.addRange(range)
      this.clearStoredMarks()
      this.editor.postMarkState()
      return
    }
    if(!["insertText", "insertReplacementText", "insertFromPaste"].includes(event.inputType) || !event.data) return
    const state = this.svgState(context)
    event.preventDefault()
    const current = this.svgValues(context.range.startContainer)
    if(context.range.collapsed && context.range.startContainer instanceof Text
      && markNames.every(mark => state.marks.includes(mark) === current.marks.has(mark))
      && styleMarkNames.every(property => state.styles[property] === current.styles[property])
      && markAttributeOptionsFor("a").every(({name}) => (state.attributes.a?.[name] ?? "") === (current.attributes.a?.[name] ?? ""))) {
      const node = context.range.startContainer
      const offset = context.range.startOffset + event.data.length
      node.insertData(context.range.startOffset, event.data)
      context.selection.setBaseAndExtent(node, offset, node, offset)
      this.storeMarks(new Set(state.marks), context.selection)
      this.storeStyles(state.styles, context.selection)
      this.storeAttributes(state.attributes, context.selection)
      context.block.dispatchEvent(new InputEvent("input", {bubbles: true, inputType: event.inputType, data: event.data}))
      this.editor.postMarkState()
      return
    }
    context.range.deleteContents()
    const text = document.createTextNode(event.data)
    context.range.insertNode(text)
    context.selection.setBaseAndExtent(text, 0, text, text.length)
    const inserted = this.svgContext()!
    const styles: Record<string, string> = {
      "font-weight": state.marks.includes("b") ? "bold" : "normal",
      "font-style": state.marks.includes("i") ? "italic" : "normal",
      "text-decoration-line": [state.marks.includes("u") ? "underline" : "", state.marks.includes("s") ? "line-through" : ""].filter(Boolean).join(" ") || "none",
      ...Object.fromEntries(styleMarkNames.map(property => [property === "color" ? "fill" : property, state.styles[property] ?? ""])),
    }
    this.editSVG(inserted, styles, state.marks.includes("a") ? state.attributes.a ?? {} : null)
    context.selection.collapseToEnd()
    this.storeMarks(new Set(state.marks), context.selection)
    this.storeStyles(state.styles, context.selection)
    this.storeAttributes(state.attributes, context.selection)
    context.block.dispatchEvent(new InputEvent("input", {bubbles: true, inputType: event.inputType, data: event.data}))
    this.editor.postMarkState()
  }

  private observer: MutationObserver | null = null
  private fontResources = new Map<string, string>()
  private stateRefreshQueued = false
  /** `null` inherits the live DOM marks; a Set is an explicit typing state. */
  private storedMarks: Set<MarkName> | null = null
  /** `null` inherits inline styles; an object is an explicit typing state. */
  private storedStyles: StyleMarkValues | null = null
  /** Element-specific attributes to apply to the next typed mark at a caret. */
  private storedAttributes: MarkAttributeValues | null = null
  /** Apply Popup to the next typed text at this caret. */
  private storedPopup = false
  private storedSelection: StoredSelection | null = null
  private linkKindDraft: {identity: string, token: string, kind: InputLinkKind} | null = null
  private linkNodeIDs = new WeakMap<Node, string>()
  private attachmentRequest: {token: string, identity: string, href: string | null, draft: boolean} | null = null
  private attachmentConfirmation: {id: string, resolve: (confirmed: boolean) => void} | null = null
  private attachmentPreview: {element: Element, timer: ReturnType<typeof setTimeout>} | null = null
  private editingLink = false
  private automaticLinkBlock: Element | null = null
  private automaticLinkTypingBlock: Element | null = null
  private composing = false
  private automaticLinks = new WeakMap<Element, {text: string, href: string}>()

  private readonly handleHistoryTransaction = (transaction: Transaction) => {
    if(!(transaction.origin instanceof UndoManager)) return
    // Undo/redo restores authored DOM verbatim, including plain URL text.
    this.observer?.takeRecords()
    this.automaticLinkBlock = null
    this.automaticLinkTypingBlock = null
    this.queueStateRefresh()
  }

  private editedLinkBlock() {
    const selection = document.getSelection()
    if(!selection?.anchorNode || !selection.focusNode || this.editor.features.selection.isCaptureSelection) return null
    const block = this.closestBlock(selection.anchorNode)
    if(!block || block !== this.closestBlock(selection.focusNode) || !block.isConnected
      || !this.editor.features.manipulation.isTextBlock(block)
      || !this.isEditableHTMLContext(selection.anchorNode, block)
      || block.closest("a, code, pre, kbd, samp, textarea")
      || this.allowedMarksAt(selection.anchorNode)?.includes("a") === false) return null
    return block
  }

  private queueAutomaticLinks(records?: MutationRecord[]) {
    if(records && !records.some(record => record.type === "characterData" || record.type === "childList")) return
    const block = this.editedLinkBlock()
    if(!block || records && !records.some(record => (record.type === "characterData" || record.type === "childList")
      && (block.contains(record.target) || Array.from(record.addedNodes).some(node => node.contains(block))))) return
    this.automaticLinkBlock = block
    this.queueStateRefresh()
  }

  private trackAutomaticLinkTyping(data: string | null) {
    if(data) this.automaticLinkTypingBlock = /\s$/u.test(data) ? null : this.editedLinkBlock()
  }

  allowAutomaticLinksAfterPaste() {
    this.automaticLinkTypingBlock = null
  }

  /** Called before a paragraph or line break moves the caret. */
  finishAutomaticLinkBeforeBreak() {
    const block = this.automaticLinkTypingBlock
    if(!block || this.composing || !document.getSelection()?.isCollapsed || block !== this.editedLinkBlock()) return
    this.automaticLinkTypingBlock = null
    this.applyAutomaticLinks(block, true)
  }

  private applyAutomaticLinks(block: Element, beforeBreak = false) {
    if(this.editor.isEditingLocked || !block.isConnected || block !== this.editedLinkBlock() || this.readerMarks && !this.readerMarks().has("link")) return
    const selection = document.getSelection()!
    const anchor = this.textOffset(block, selection.anchorNode!, selection.anchorOffset)
    const focus = this.textOffset(block, selection.focusNode!, selection.focusOffset)
    if(anchor === null || focus === null) return
    const caretContainer = selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode!.parentElement
    const currentLink = caretContainer?.closest("a")
    const deferTyping = selection.isCollapsed && this.automaticLinkTypingBlock === block
      && !(currentLink && this.automaticLinks.has(currentLink))
    let changed = false
    // Only links created here may be reinterpreted as their text is edited.
    const links = Array.from(block.querySelectorAll("a")).filter(link => this.closestBlock(link) === block
      && !link.closest("code, pre, kbd, samp, [contenteditable='false'], [hidden], [inert]")
      && !atomicEditingContainer(link, this.editor.schema) && this.allowedMarksAt(link)?.includes("a") !== false)
    const changedURLs = new Set<string>()
    for(const link of links) {
      const previous = this.automaticLinks.get(link)
      if(!previous) continue
      if(link.getAttribute("href") !== previous.href) this.automaticLinks.delete(link)
      else if(link.textContent !== previous.text) changedURLs.add(previous.href)
    }
    for(const link of links) {
      const previous = this.automaticLinks.get(link)
      if(!previous || !changedURLs.has(previous.href)) continue
      link.replaceWith(...Array.from(link.childNodes))
      this.automaticLinks.delete(link)
      changed = true
    }
    let text = ""
    let parts: {node: Text, start: number}[] = []
    const flush = () => {
      const first = parts[0]?.node
      const runStart = first && (deferTyping || beforeBreak) ? this.textOffset(block, first, 0) : null
      const caret = runStart === null ? null : anchor - runStart
      const replacements: {node: Text, start: number, end: number, href: string}[] = []
      let partIndex = 0
      for(const match of text.matchAll(automaticLinkPattern)) {
        let value = match[0].replace(/[.,;:!?]+$/, "")
        for(const [open, close] of [["(", ")"], ["[", "]"], ["{", "}"]]) {
          let balance = 0
          for(const character of value) balance += character === open ? 1 : character === close ? -1 : 0
          while(balance < 0 && value.endsWith(close)) { value = value.slice(0, -1); balance++ }
        }
        const start = match.index!, end = start + value.length
        if(caret !== null) {
          if(beforeBreak && end > caret) continue
          // The current token may grow even after its prefix parses as a URL.
          if(deferTyping && start < caret && caret <= text.length && !/\s/u.test(text.slice(end, caret))) continue
        }
        const address = match.groups?.email
          ? `mailto:${encodeURIComponent(value).replace(/%40/g, "@").replace(/%2B/g, "+")}` : value
        const href = normalizeLinkHref(address)
        if(!href) continue
        const hostname = match.groups?.email ? value.slice(value.lastIndexOf("@") + 1) : new URL(href).hostname
        const domain = hostname.replace(/\.$/, "")
        const tldSeparator = domain.lastIndexOf(".")
        if(tldSeparator <= 0 || !ianaTLDs.has(domain.slice(tldSeparator + 1).toUpperCase())) continue
        while(partIndex < parts.length && parts[partIndex].start + parts[partIndex].node.length <= start) partIndex++
        for(let index = partIndex; index < parts.length && parts[index].start < end; index++) {
          const part = parts[index]
          replacements.push({node: part.node, start: Math.max(0, start - part.start),
            end: Math.min(part.node.length, end - part.start), href})
        }
      }
      // Apply from the end so offsets in each original text node stay valid.
      for(const {node, start, end, href} of replacements.reverse()) {
        if(start >= end || !node.isConnected) continue
        if(end < node.length) node.splitText(end)
        const content = start ? node.splitText(start) : node
        const link = document.createElement("a")
        link.setAttribute("href", href)
        link.setAttribute("target", "_blank")
        link.setAttribute("rel", "noopener noreferrer")
        content.replaceWith(link)
        link.append(content)
        this.automaticLinks.set(link, {text: content.data, href})
        changed = true
      }
      text = ""
      parts = []
    }
    const visit = (node: Node) => {
      if(node instanceof Text) { parts.push({node, start: text.length}); text += node.data; return }
      if(!(node instanceof Element)) return
      if(node !== block && (node.namespaceURI !== "http://www.w3.org/1999/xhtml"
        || isOutOfFlow(node)
        || node.matches("a, code, pre, kbd, samp, script, style, template, textarea, br, [contenteditable='false'], [hidden], [inert]")
        || this.editor.schema.isBlock(node) || this.allowedMarksAt(node)?.includes("a") === false
        || isAtomicEditingElement(node, this.editor.schema))) { flush(); return }
      Array.from(node.childNodes).forEach(visit)
    }
    visit(block)
    flush()
    if(changed) {
      const [anchorNode, anchorOffset] = this.textPoint(block, anchor)
      const [focusNode, focusOffset] = this.textPoint(block, focus)
      if(anchorNode.isConnected && focusNode.isConnected
        && (selection.anchorNode !== anchorNode || selection.anchorOffset !== anchorOffset
          || selection.focusNode !== focusNode || selection.focusOffset !== focusOffset)) {
        selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
      }
      if(beforeBreak) {
        const link = anchorNode.parentElement?.closest("a")
        if(link && this.automaticLinks.has(link) && this.textOffset(link, anchorNode, anchorOffset) === link.textContent?.length) {
          const range = selection.getRangeAt(0)
          range.setStartAfter(link)
          range.collapse(true)
        }
      }
      this.observer?.takeRecords()
    }
  }

  actions = {
    insertPopup: ({}: {type: "insertPopup"}) => this.insertPopup(),
    togglePopup: ({}: {type: "togglePopup"}) => this.togglePopup(),
    selectLinkKind: ({kind, toggle}: {type: "selectLinkKind", kind: LinkKind, toggle?: boolean}) => this.selectLinkKind(kind, toggle),
    removeLinkKind: ({kind}: {type: "removeLinkKind", kind: LinkKind}) => this.removeLinkKind(kind),
    cancelLinkKindDraft: ({identity}: {type: "cancelLinkKindDraft", identity: string}) => {
      if(this.#widgetLinkDraft?.identity === identity) {
        this.#widgetLinkDraft = null
        this.editor.postMarkState()
        return
      }
      if(this.linkKindDraft?.token !== identity) return
      this.linkKindDraft = null
      this.editor.postMarkState()
    },
    editLink: (edit: LinkEdit & {type: "editLink"}) => this.editLink(edit),
    toggleAttachment: ({}: {type: "toggleAttachment"}) => this.toggleAttachment(),
    attach: (action: AttachmentSource & {type: "attach", identity: string}) => this.attach(action.identity, action),
    previewAttachmentMedia: ({identity, mediaId}: AttachmentMediaPreview & {type: "previewAttachmentMedia"}) =>
      this.previewAttachmentMedia(identity, mediaId),
    resolveAttachmentConfirmation: ({id, confirmed}: {type: "resolveAttachmentConfirmation", id: string, confirmed: boolean}) => {
      if(this.attachmentConfirmation?.id !== id) return
      this.attachmentConfirmation.resolve(confirmed === true)
      this.attachmentConfirmation = null
    },
    addMark: ({mark}: {type: "addMark", mark: MarkName}) => this.addMark(mark),
    removeMark: ({mark}: {type: "removeMark", mark: MarkName}) => this.removeMark(mark),
    toggleMark: ({mark}: {type: "toggleMark", mark: MarkName}) => this.toggleMark(mark),
    toggleMarkGroup: ({mark}: {type: "toggleMarkGroup", mark: MarkName}) => this.toggleMarkGroup(mark),
    setMarkGroup: ({primary, marks}: {type: "setMarkGroup", primary: MarkName, marks: MarkName[]}) =>
      this.setMarkGroup(primary, marks),
    setMarkType: ({primary, mark}: {type: "setMarkType", primary: MarkName, mark: MarkName}) =>
      this.setMarkType(primary, mark),
    setMarkAttribute: ({mark, attribute, value}: {
      type: "setMarkAttribute"
      mark: MarkName
      attribute: string
      value: string | null
    }) => this.setMarkAttribute(mark, attribute, value),
    createRuby: ({annotation, fallback}: {type: "createRuby", annotation: string, fallback: boolean}) =>
      this.createRuby(annotation, fallback),
    setRubyAnnotation: ({index, expected, value}: {
      type: "setRubyAnnotation", index: number, expected: string, value: string
    }) => this.setRubyComponent("rt", index, expected, value),
    addRubyAnnotation: ({value}: {type: "addRubyAnnotation", value: string}) => this.addRubyAnnotation(value),
    removeRubyAnnotation: ({index, expected}: {
      type: "removeRubyAnnotation", index: number, expected: string
    }) => this.removeRubyAnnotation(index, expected),
    addRubyFallback: ({}: {type: "addRubyFallback"}) => this.addRubyFallback(),
    setRubyFallback: ({index, expected, value}: {
      type: "setRubyFallback", index: number, expected: string, value: string
    }) => this.setRubyComponent("rp", index, expected, value),
    removeRubyFallback: ({}: {type: "removeRubyFallback"}) => this.removeRubyFallback(),
    removeRuby: ({}: {type: "removeRuby"}) => this.removeRuby(),
    setStyleMark: ({property, value, fontStylesheet}: {type: "setStyleMark", property: StyleMarkName, value: string, fontStylesheet?: string}) =>
      this.setStyleMark(property, value, fontStylesheet),
    increaseFontSize: ({}: {type: "increaseFontSize"}) => this.adjustFontSize(1),
    decreaseFontSize: ({}: {type: "decreaseFontSize"}) => this.adjustFontSize(-1),
    removeMarks: ({}: {type: "removeMarks"}) => this.removeMarks(),
  } as const

  #widgetMarkStates = new WeakMap<Element, {values: Partial<Record<WidgetMarkName, boolean | string>>, identity: string}>()
  #widgetLinkDraft: {widget: Element, identity: string} | null = null
  #widgetFocus: {widget: HTMLElement, target: HTMLElement} | null = null
  resolveWidgetShortcut?: (event: KeyboardEvent) => string | undefined
  /** A local link keyboard can collect the address before inserting an anchor. */
  requestLinkEditing?: () => void
  /** Intersection of inline permissions across the live reader selection. */
  readerMarks?: () => ReadonlySet<string>

  captureListeners: DocumentListenerMap = {
    "ww-markstate": event => {
      const widget = this.editor.features.widget.hostEventTarget(event)
      if(!widget || !event.detail || typeof event.detail !== "object" || Array.isArray(event.detail)) return
      const values = Object.fromEntries(Object.entries(event.detail).filter(([name, value]) => isWidgetMarkName(name)
        && (isStyleMarkName(name) ? typeof value === "string" : typeof value === "boolean" || name === "a" && typeof value === "string")))
      this.#widgetMarkStates.set(widget, {values, identity: crypto.randomUUID()})
      if(this.#widgetLinkDraft?.widget === widget) this.#widgetLinkDraft = null
      if(this.widgetMarkContext()?.widget === widget) this.editor.postMarkState()
    },
    focusin: event => {
      const widget = focusedWidgetHost()
      const origin = event.composedPath()[0]
      const previous = this.#widgetFocus
      this.#widgetFocus = widget && this.editor.features.widget.isWidget(widget)
        ? {widget, target: origin instanceof HTMLElement ? origin : widget} : null
      if(this.#widgetLinkDraft?.widget !== widget) this.#widgetLinkDraft = null
      if(this.#widgetFocus || previous) this.editor.postMarkState()
    },
    focusout: event => {
      if(!widgetHostForShadowInteraction(event, this.editor.schema)) return
      // Focus can leave the frame through the ribbon. During focusout the
      // browser can still report that this frame has focus.
      requestAnimationFrame(() => {
        if(!this.isEnabled) return
        this.editor.postMarkState()
      })
    },
    pointerdown: event => {
      if(this.#widgetFocus && widgetHostForShadowInteraction(event, this.editor.schema) !== this.#widgetFocus.widget) {
        this.#widgetFocus = null
        this.#widgetLinkDraft = null
      }
    },
    keydown: event => {
      if(widgetHostForShadowInteraction(event, this.editor.schema) && this.widgetMarkContext()) this.handleShortcut(event)
    },
  }

  private widgetMarkContext() {
    if(this.editor.options.reader || this.editor.isEditingLocked) return null
    const focused = focusedWidgetHost()
    const retained = this.#widgetFocus?.target.isConnected && window !== window.parent && !document.hasFocus() ? this.#widgetFocus : null
    const captured = this.editor.features.selection.captureSelectedWidget
    const widget = focused ?? retained?.widget ?? (captured && this.#widgetMarkStates.has(captured) ? captured : null)
    if(!widget || !document.body.contains(widget) || !this.editor.features.widget.isWidget(widget)) return null
    const selection = document.getSelection()
    if(isContentfulWidget(widget, this.editor.schema) && selection?.anchorNode && selection.focusNode
      && widget.contains(selection.anchorNode) && widget.contains(selection.focusNode)
      && ($.isTextSelection || $.isEmptySelection || $.isGapSelection) && !widget.shadowRoot?.activeElement) return null
    const raw = (widget.constructor as {marks?: unknown}).marks
    const declared = parseWidgetMarks(typeof raw === "string" ? raw : "")
    let field = widget.shadowRoot?.activeElement ?? (retained?.widget === widget ? retained.target : null)
    while(field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement
    const restriction = field?.closest("[data-ww-marks]")?.getAttribute("data-ww-marks")
    const allowed = parseWidgetMarks(restriction)
    const names = widgetMarkNames.filter(name => (!declared || declared.includes(name)) && (!allowed || allowed.includes(name)))
    const report = this.#widgetMarkStates.get(widget)
    return {widget, names, state: report?.values ?? {}, identity: report?.identity}
  }

  focusWidgetText() {
    const context = this.widgetMarkContext()
    if(!context?.names.length || this.#widgetFocus?.widget !== context.widget || !this.#widgetFocus.target.isConnected) return false
    let {target} = this.#widgetFocus
    let active = context.widget.shadowRoot?.activeElement
    while(active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
    if(active instanceof HTMLElement) target = active
    window.focus()
    if(target.isConnected) target.focus({preventScroll: true})
    return document.activeElement === context.widget
  }

  private sendWidgetMark(context: NonNullable<ReturnType<MarkFeature["widgetMarkContext"]>>, name: WidgetMarkName, value?: string | null) {
    if(!context.names.includes(name)) return false
    if(document.activeElement !== context.widget) this.focusWidgetText()
    if(!context.widget.isConnected) return false
    const handled = !context.widget.dispatchEvent(new CustomEvent("ww-mark", {bubbles: true, composed: true, cancelable: true,
      detail: {name, value}}))
    if(handled) this.editor.postMarkState()
    return handled
  }

  activeListeners: DocumentListenerMap = {
    beforeinput: event => this.handleBeforeInput(event),
    keydown: event => this.handleShortcut(event),
    input: event => {
      const input = event as InputEvent
      if(input.isComposing) return
      if(["insertText", "insertReplacementText", "insertCompositionText"].includes(input.inputType)) this.trackAutomaticLinkTyping(input.data)
      if(input.inputType === "insertFromPaste") this.allowAutomaticLinksAfterPaste()
      this.queueAutomaticLinks()
    },
    compositionstart: () => { this.composing = true },
    compositionend: event => {
      this.composing = false
      this.trackAutomaticLinkTyping(event.data)
      this.queueAutomaticLinks()
    },
    selectionchange: () => {
      if(this.automaticLinkTypingBlock && this.automaticLinkTypingBlock !== this.editedLinkBlock()) this.automaticLinkTypingBlock = null
      this.clearStoredMarksIfSelectionChanged()
      this.syncFonts()
    },
  }

  enable() {
    if(this.isEnabled) return
    super.enable()
    const FrameMutationObserver = document.defaultView?.MutationObserver ?? MutationObserver
    this.blockObserver = new FrameMutationObserver(this.clearBlockCache)
    this.blockObserver.observe(document.documentElement, {subtree: true, childList: true, attributes: true})
    const observer = new FrameMutationObserver(records => {
      if(!records.some(isAuthoredMutation)) return
      this.queueAutomaticLinks(records)
      if(!this.editor.features.table.deferResizeMutationWork(records, "refreshMarks", this.queueStateRefresh)) this.queueStateRefresh()
    })
    try {
      observer.observe(document.body, {
        attributes: true, attributeOldValue: true,
        attributeFilter: ["style", "class", "id", "title", "aria-label", "is", attachmentDraftAttribute, ...markAttributeNames, ...svgStyleNames],
        childList: true,
        characterData: true, characterDataOldValue: true,
        subtree: true,
      })
      observer.observe(document.head, {attributes: true, attributeOldValue: true, childList: true, characterData: true, characterDataOldValue: true, subtree: true})
      this.observer = observer
      this.syncFonts()
      this.editor.doc.doc.on("afterTransaction", this.handleHistoryTransaction)
    }
    catch {
      observer.disconnect()
    }
  }

  disable() {
    if(!this.isEnabled) return
    this.editor.doc.doc.off("afterTransaction", this.handleHistoryTransaction)
    this.observer?.disconnect()
    this.observer = null
    this.blockObserver?.disconnect()
    this.blockObserver = null
    this.clearBlockCache()
    this.automaticLinkBlock = null
    this.automaticLinkTypingBlock = null
    this.composing = false
    this.stateRefreshQueued = false
    this.linkKindDraft = null
    this.attachmentRequest = null
    this.clearAttachmentPreview()
    this.attachmentConfirmation?.resolve(false)
    this.attachmentConfirmation = null
    this.clearStoredMarks()
    this.#widgetLinkDraft = null
    this.#widgetFocus = null
    this.#widgetMarkStates = new WeakMap()
    super.disable()
  }

  /** Marks allowed by the nearest widget whose editing config restricts them,
   * or undefined when every mark is allowed. */
  allowedMarksAt(node: Node | null): MarkName[] | undefined {
    let element = node instanceof Element ? node : node?.parentElement ?? null
    const toggle = element?.closest(".ww-popup button[popovertarget]")
    const insidePopupToggle = !!toggle && popupElementRole(toggle) === "toggle"
    while(element && element !== document.body) {
      const marks = this.editor.schema.get(element)?.marks
      if(marks) return markNames.filter(mark => marks.includes(mark) && (!insidePopupToggle || mark !== "a"))
      element = element.parentElement
    }
    if(insidePopupToggle) return markNames.filter(mark => mark !== "a")
  }

  /** Whether a widget around the selection allows `mark` (`span` for styles). */
  private isMarkAllowed(mark: MarkName) {
    if(this.readerMarks && mark !== "a" && mark !== "span" && !this.readerMarks().has(mark)) return false
    if(mark === "a" && (this.storedPopup || this.selectionIntersectsPopupToggle())) return false
    const allowed = this.allowedMarksAt(document.getSelection()?.anchorNode ?? null)
    return !allowed || allowed.includes(mark)
  }

  private selectionIntersectsPopupToggle() {
    const selection = document.getSelection()
    if(!selection?.rangeCount || !selection.anchorNode) return false
    const element = selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode.parentElement
    const toggle = element?.closest(".ww-popup button[popovertarget]")
    if(toggle && popupElementRole(toggle) === "toggle") return true
    if(selection.isCollapsed) return false
    const range = selection.getRangeAt(0)
    return Array.from(document.body.querySelectorAll(".ww-popup button[popovertarget]"))
      .some(candidate => popupElementRole(candidate) === "toggle" && range.intersectsNode(candidate))
  }

  /** Reads the current selection and its ancestors afresh on every call. */
  getState(): MarkState {
    if(this.editor.features.table.hasCellSelection) return {canMark: false, marks: []}
    const widget = this.widgetMarkContext()
    if(widget) {
      const allowedMarks = widget.names.filter((name): name is MarkName => !isStyleMarkName(name))
      return {canMark: widget.names.length > 0, marks: allowedMarks.filter(name => Boolean(widget.state[name])),
        allowedMarks, widgetMarks: widget.names}
    }
    const state = this.getUnrestrictedState()
    if(state.spatialSelection) return state
    if(this.storedPopup || this.linkPopupToggle()) state.popupActive = true
    const allowed = this.svgContext() || this.editor.features.math.activeMath
      ? undefined
      : this.allowedMarksAt(document.getSelection()?.anchorNode ?? null)
    const restricted = this.storedPopup || this.selectionIntersectsPopupToggle()
      ? markNames.filter(mark => mark !== "a" && (!allowed || allowed.includes(mark))) : allowed
    if(!restricted) return state
    return {...state, canMark: state.canMark && restricted.length > 0, allowedMarks: restricted}
  }

  private getUnrestrictedState(): MarkState {
    const svg = this.svgContext()
    if(svg) return this.svgState(svg)
    if(this.editor.features.math.activeMath) {
      const {canMark, marks} = this.editor.features.math.getFormatting()
      return {canMark, marks}
    }
    this.clearStoredMarksIfSelectionChanged()
    const spatial = this.spatialMarkRuns()
    if(spatial) {
      const marks = spatial.flatMap(run => run.text.map(node => this.marksAt(node, run.container, false)))
      const active = markNames.filter(mark => marks.length > 0 && marks.every(current => current.has(mark)))
      const restrictions = spatial.map(run => this.allowedMarksAt(run.container))
      const allowedMarks = markNames.filter(mark => restrictions.some(allowed => !allowed || allowed.includes(mark)))
      return {canMark: allowedMarks.length > 0, spatialSelection: this.spatialSelectionKey, marks: active,
        ...(allowedMarks.length === markNames.length || !marks.length ? {} : {allowedMarks})}
    }
    const caret = this.getCaret()
    if(caret) {
      const marks = this.storedMarks ?? this.marksAt(caret.range.startContainer, caret.block)
      return {canMark: true, marks: markNames.filter(mark => marks.has(mark))}
    }

    const context = this.getSelection()
    if(!context) return {canMark: this.editor.features.math.selectedFormulas.length > 0
      || !this.editor.features.selection.isCaptureSelection && this.selectedSVGTextRoots().length > 0, marks: []}

    const marks = new Set<MarkName>()
    for(const {node} of context.text) {
      this.marksAt(node, context.block).forEach(mark => marks.add(mark))
    }
    return {canMark: true, marks: markNames.filter(mark => marks.has(mark))}
  }

  /** Inline span style values shared by the entire selection, or effective at a caret. */
  getStyleState(): StyleMarkValues {
    const widget = this.widgetMarkContext()
    if(widget) return Object.fromEntries(widget.names.flatMap(name => isStyleMarkName(name) && typeof widget.state[name] === "string"
      ? [[name, widget.state[name]]] : []))
    const svg = this.svgContext()
    if(svg) return this.svgState(svg).styles
    if(this.editor.features.math.activeMath) {
      const {styles} = this.editor.features.math.getFormatting()
      return Object.fromEntries(styleMarkNames.flatMap(property => styles[property] ? [[property, styles[property]]] : []))
    }
    this.clearStoredMarksIfSelectionChanged()
    const spatial = this.spatialMarkRuns()
    if(spatial) {
      const styles = spatial.flatMap(run => run.text.map(node => this.stylesAt(node, run.container, false)))
      return Object.fromEntries(styleMarkNames.flatMap(property => {
        const value = styles[0]?.[property]
        return value && styles.every(current => current[property] === value) ? [[property, value]] : []
      }))
    }
    const caret = this.getCaret()
    if(caret) return {...(this.storedStyles ?? this.stylesAt(caret.range.startContainer, caret.block))}

    const context = this.getSelection()
    if(!context) return {}
    const styles: StyleMarkValues = {}
    for(const property of styleMarkNames) {
      const values = context.text.map(({node}) => this.stylesAt(node, context.block)[property] ?? "")
      if(values.length && values[0] && values.every(value => value === values[0])) styles[property] = values[0]
    }
    return styles
  }

  /** Element-specific attribute values shared by the selected runs. */
  getAttributeState(): MarkAttributeValues {
    if(this.widgetMarkContext()) return {}
    const svg = this.svgContext()
    if(svg) return this.svgState(svg).attributes
    this.clearStoredMarksIfSelectionChanged()
    const caret = this.getCaret()
    if(caret) {
      const stored = this.storedAttributes
      const attributes = this.attributesAt(caret.range.startContainer, caret.block)
      return this.cloneAttributeValues(stored ?? attributes)
    }

    const spatial = this.spatialMarkRuns()
    const context = spatial ? null : this.getSelection()
    if(!context && !spatial) return {}
    const result: MarkAttributeValues = {}
    for(const mark of markNames) {
      const options = markAttributeOptionsFor(mark)
      if(!options.length) continue
      const elements = spatial ? this.spatialMarkElements(spatial, mark) : this.markElementsForSelection(context!, mark)
      if(!elements.length) continue
      result[mark] = Object.fromEntries(options.filter(option => !["download", "data-reference", "data-reference-locator"].includes(option.name) || elements.every(element => element.hasAttribute(option.name))).map(option => {
        const values = elements.map(element => element.getAttribute(option.name) ?? "")
        const value = values.every(candidate => candidate === values[0]) ? values[0] : ""
        return [option.name, value]
      }))
    }
    return result
  }

  /** Keyboard state carries no retained DOM nodes across the editor boundary. */
  private linkSelection(allowUnmarked = false) {
    const state = this.getState()
    if(!state.canMark || this.editor.features.math.activeMath) return null
    const svg = this.svgContext()
    if(state.spatialSelection) {
      const runs = this.spatialMarkRuns()!
      const anchors = this.spatialMarkElements(runs, "a")
      if(!state.marks.includes("a") || !anchors.length) return null
      const selection = document.getSelection()
      if(!selection?.rangeCount) return null
      const range = selection.getRangeAt(0).cloneRange()
      const context = {selection, range, block: runs[0].container}
      const attributes = this.getAttributeState().a ?? {}
      if(anchors.some(anchor => anchor.matches(attachmentMark))) return null
      const text = runs.map(run => run.text.map(node => node.data).join("")).join("\n")
      const identity = JSON.stringify([this.spatialMarkRoots().map(root => this.linkNodeID(root)), text,
        anchors.map(anchor => [this.linkNodeID(anchor), Array.from(anchor.attributes, attribute => [attribute.name, attribute.value])])])
      return {context, anchor: undefined, popup: null, attributes, href: attributes.href ?? "",
        attachment: false, active: true, identity, svg: false, text}
    }
    const active = state.marks.includes("a")
    const popup = allowUnmarked ? this.linkPopupToggle() : null
    if(!active && !(allowUnmarked && (svg || popup || this.attachmentTarget()))) return null
    const context = svg ?? this.getCaret() ?? this.getSelection()
    if(!context) return null
    const {range} = context
    if(!range.startContainer.isConnected || !range.endContainer.isConnected) return null
    const anchors = svg ? (range.collapsed ? [range.startContainer] : svg.text.map(({node}) => node))
      .map(node => this.svgValues(node).link).filter(anchor => anchor !== null)
      : range.collapsed ? [this.markElementAt(range.startContainer, context.block, "a")].filter(anchor => anchor !== null)
      : this.markElementsForSelection(context as MarkSelection, "a")
    const anchor = anchors[0]
    if(anchors.some(other => other !== anchor)) return null
    if(!range.collapsed && anchor) {
      const linkRange = range.cloneRange()
      // Include selections that select the anchor itself from its parent.
      linkRange.selectNode(anchor)
      if(range.compareBoundaryPoints(Range.START_TO_START, linkRange) < 0
        || range.compareBoundaryPoints(Range.END_TO_END, linkRange) > 0) return null
    }
    if(!range.collapsed && !anchor && !allowUnmarked) return null
    const attributes = {...(this.getAttributeState().a ?? {})}
    const href = attributes.href ?? ""
    const attachment = anchor instanceof HTMLAnchorElement && anchor.matches(attachmentMark)
      || attributes.download !== undefined && /^data:/i.test(href)
    if(attachment && !allowUnmarked) return null
    const text = range.toString()
    const popupContent = popup && popupContentForToggle(popup)
    const identity = JSON.stringify([this.linkNodeID(range.startContainer), range.startOffset,
      this.linkNodeID(range.endContainer), range.endOffset, text, attributes,
      anchors.map(anchor => [this.linkNodeID(anchor), Array.from(anchor.attributes).flatMap(attribute => {
        const value = attribute.name === "class" ? authoredClassValue(attribute.value) : attribute.value
        return attribute.name === "class" && !value ? [] : [[attribute.name, value]]
      })]), popupContent && [this.linkNodeID(popupContent), popupContent.innerHTML]])
    return {context, anchor, popup, attributes, href, attachment, active, identity, svg: !!svg, text}
  }

  getLinkState(): LinkSelectionState | null {
    const widget = this.widgetMarkContext()
    if(widget) {
      if(!widget.names.includes("a")) return null
      const draft = this.#widgetLinkDraft?.widget === widget.widget ? this.#widgetLinkDraft : null
      const identity = draft?.identity ?? (widget.state.a ? widget.identity : undefined)
      if(!identity) return null
      const href = typeof widget.state.a === "string" ? widget.state.a : ""
      return {active: true, kind: "link", identity, href, text: "",
        attributes: {}, targets: [], referenceAllowed: false, plainOnly: true}
    }
    const draft = this.linkKindDraft
    const selection = this.linkSelection(!!draft)
    const pending = draft && draft.identity === selection?.identity ? draft : null
    if(!pending && draft) this.linkKindDraft = null
    if(!selection || !pending && (selection.attachment || !selection.active)) return null
    const {attributes, text, svg} = selection
    const href = selection.attachment ? "" : selection.href
    if(selection.attachment) {
      delete attributes.href
      delete attributes.download
    }
    const kind = pending?.kind ?? linkKindFromAttributes(attributes, href)
    const targets = new Map<string, string>()
    const ids = new Set<string>()
    const duplicateIDs = new Set<string>()
    for(const element of document.querySelectorAll("[id]")) {
      if(ids.has(element.id)) duplicateIDs.add(element.id)
      ids.add(element.id)
    }
    const visit = (element: Element) => {
      if(element.localName.includes("-") || element.hasAttribute("is") || element.namespaceURI !== "http://www.w3.org/1999/xhtml") return
      if(element.id && !duplicateIDs.has(element.id)) {
        const label = (element.getAttribute("aria-label") || element.textContent || element.id).trim().replace(/\s+/g, " ").slice(0, 100)
        targets.set(`#${encodeURIComponent(element.id)}`, label || element.id)
      }
      for(const child of element.children) visit(child)
    }
    for(const element of document.body.children) visit(element)
    const references = collectReferences(document.body).filter(reference => !reference.conflict)
      .map(reference => ({href: reference.href, label: reference.data.title, data: JSON.stringify(reference.data)}))
    return {active: true, identity: pending?.token ?? selection.identity, kind, href, attributes, text,
      targets: Array.from(targets, ([href, label]) => ({href, label})), references, referenceAllowed: !svg}
  }

  private linkNodeID(node: Node) {
    let id = this.linkNodeIDs.get(node)
    if(!id) { id = crypto.randomUUID(); this.linkNodeIDs.set(node, id) }
    return id
  }

  private attachmentTarget(allowDraft = true) {
    if(this.editor.isEditingLocked || this.widgetMarkContext() || this.editor.features.math.activeMath || !this.isMarkAllowed("a")) return null
    if(!allowDraft) {
      const selection = document.getSelection()
      if(!selection?.rangeCount) return null
      const {startContainer, startOffset, collapsed} = selection.getRangeAt(0)
      const element = startContainer instanceof Element ? startContainer : startContainer.parentElement
      const first = collapsed ? null : startContainer.childNodes[startOffset]
      if(!element?.closest(attachmentMark) && !(first instanceof HTMLAnchorElement && first.matches(attachmentMark))) return null
    }
    const caret = this.getCaret()
    const selection = caret ? null : this.getSelection()
    const context = caret ?? selection
    if(!context || context.block.namespaceURI !== "http://www.w3.org/1999/xhtml") return null
    const {range, block} = context
    const anchors = selection ? this.markElementsForSelection(selection, "a")
      : [this.markElementAt(range.startContainer, block, "a")].filter(anchor => anchor !== null)
    const anchor = anchors[0]
    const existing = anchor instanceof HTMLAnchorElement && anchor.matches(attachmentMark)
    if(!existing && !allowDraft) return null
    if(anchors.some(other => other !== anchor)) return null
    if(anchor && !range.collapsed) {
      const boundary = range.cloneRange()
      boundary.selectNode(anchor)
      if(range.compareBoundaryPoints(Range.START_TO_START, boundary) < 0
        || range.compareBoundaryPoints(Range.END_TO_END, boundary) > 0) return null
    }
    if(!anchor) {
      const points = [range.startContainer, range.endContainer]
        .map(node => node instanceof Element ? node : node.parentElement)
      if(selection?.split || points.some(point => point?.closest(attachmentInteractive))
        || cloneRangeContents(range).querySelector(attachmentInteractive)) return null
    }
    const identity = JSON.stringify([this.linkNodeID(range.startContainer), range.startOffset,
      this.linkNodeID(range.endContainer), range.endOffset, range.toString(),
      anchor && [this.linkNodeID(anchor), existing, anchor.getAttribute("download"), anchor.getAttribute("data-reference")]])
    return {context, anchor, identity, href: anchor?.getAttribute("href") ?? null, existing}
  }

  private attachmentMedia() {
    return Array.from(document.body.querySelectorAll("img, audio, video")).flatMap(media => {
      const container = atomicEditingContainer(media, this.editor.schema)
      if(!(media instanceof HTMLImageElement || media instanceof HTMLMediaElement)
        || media.hasAttribute("is")
        || container && container !== media && !(container.matches("picture:not([is])") && media.parentElement === container)
        || media instanceof HTMLMediaElement && media.srcObject) return []
      const source = media.currentSrc || media.getAttribute("src")
      if(!source) return []
      // The picker only needs metadata. Avoid reparsing large embedded URLs on every selection update.
      let url: URL | undefined
      if(!/^data:/i.test(source)) {
        try { url = new URL(source, media.baseURI) } catch { return [] }
        if(!["http:", "https:", "data:", "blob:"].includes(url.protocol) || url.username || url.password) return []
      }
      const fallback = media instanceof HTMLImageElement ? "image" : media.localName
      let name = url?.protocol === "blob:" ? this.editor.mediaSourceFilename(url.href) : undefined
      if(url?.protocol === "http:" || url?.protocol === "https:") {
        const basename = url.pathname.split("/").pop()
        if(basename) {
          try { name = decodeURIComponent(basename) } catch { name = basename }
        }
      }
      const label = media.getAttribute("aria-label")?.trim() || media.getAttribute("alt")?.trim()
        || media.closest("figure")?.querySelector(":scope > figcaption")?.textContent?.trim() || name || fallback
      return [{id: this.linkNodeID(media), label, name, fallback, element: media, source: url?.href ?? source}]
    })
  }

  private attachmentState(target: NonNullable<ReturnType<MarkFeature["attachmentTarget"]>>): AttachmentSelectionState {
    const {identity, href, existing, anchor} = target
    const current = this.attachmentRequest
    if(current?.identity !== identity || current.href !== href || current.draft !== !existing) {
      this.attachmentRequest = {token: crypto.randomUUID(), identity, href, draft: !existing}
    }
    const filename = anchor?.getAttribute("download")
    return {identity: this.attachmentRequest!.token, ...(filename ? {filename} : {}),
      media: this.attachmentMedia().map(({id, label}) => ({id, label}))}
  }

  private previewAttachmentMedia(identity: string, mediaId: string) {
    const request = this.attachmentRequest
    if(!this.isEnabled || !request || request.token !== identity) return false
    const target = this.attachmentTarget()
    if(!target || target.identity !== request.identity || target.href !== request.href) return false
    const media = this.attachmentMedia().find(candidate => candidate.id === mediaId)
    if(!media) return false
    this.clearAttachmentPreview()
    const {element} = media
    element.scrollIntoView({block: "center", inline: "nearest", behavior: uiMotionDisabled(element) ? "instant" : "smooth"})
    setPresentationState(element, "attachment-media-preview")
    this.attachmentPreview = {element, timer: setTimeout(() => this.clearAttachmentPreview(), 2000)}
    return true
  }

  private clearAttachmentPreview() {
    if(!this.attachmentPreview) return
    clearTimeout(this.attachmentPreview.timer)
    clearPresentationState(this.attachmentPreview.element, "attachment-media-preview")
    this.attachmentPreview = null
  }

  getAttachmentState(): AttachmentSelectionState | null {
    if(this.linkKindDraft?.identity && this.linkKindDraft.identity === this.linkSelection(true)?.identity) return null
    const request = this.attachmentRequest
    const target = this.attachmentTarget(request?.draft === true)
    if(target && (target.existing || request?.draft && request.identity === target.identity && request.href === target.href)) {
      return this.attachmentState(target)
    }
    this.attachmentRequest = null
    return null
  }

  toggleAttachment(): AttachmentSelectionState | "removed" | null {
    const target = this.attachmentTarget()
    if(!target) return null
    const {anchor, context} = target
    const {range} = context
    if(target.existing && anchor && (range.collapsed || this.coversAttachment(range, anchor))) {
      this.removeLinkAnchor(anchor, context)
      return "removed"
    }
    const pending = this.attachmentRequest
    if(pending?.draft && pending.identity === target.identity && pending.href === target.href) {
      this.attachmentRequest = null
      this.editor.postMarkState()
      return "removed"
    }
    return this.activateAttachment(target)
  }

  private coversAttachment(range: Range, anchor: Element) {
    const atEdge = (node: Node, offset: number, start: boolean) => {
      // A selection of the anchor itself may use offsets in its parent.
      if(!anchor.contains(node)) return true
      if(node instanceof Text) {
        if(offset !== (start ? 0 : node.length)) return false
      }
      else {
        const children = Array.from(node.childNodes)
        if((start ? children.slice(0, offset) : children.slice(offset)).some(hasContent)) return false
      }
      while(node !== anchor) {
        for(let sibling = start ? node.previousSibling : node.nextSibling; sibling; sibling = start ? sibling.previousSibling : sibling.nextSibling) {
          if(hasContent(sibling)) return false
        }
        node = node.parentNode!
      }
      return true
    }
    const hasContent = (node: Node) => node instanceof Element || node instanceof Text && node.length > 0
    return atEdge(range.startContainer, range.startOffset, true) && atEdge(range.endContainer, range.endOffset, false)
  }

  private removeLinkAnchor(anchor: Element, {range, selection}: MarkCaret | MarkSelection) {
    this.attachmentRequest = null
    const end = this.editor.doc.beginUndoGroup()
    try {
      // Turning off a draft placed on an existing link restores that link.
      if(anchor.hasAttribute(attachmentDraftAttribute) && anchor.hasAttribute("href") && !anchor.hasAttribute("download")) {
        anchor.removeAttribute(attachmentDraftAttribute)
      }
      else {
        const parent = anchor.parentNode!
        const index = Array.from(parent.childNodes).indexOf(anchor)
        const children = Array.from(anchor.childNodes)
        const svg = anchor.namespaceURI === SVG_NAMESPACE
        const attributes = Array.from(anchor.attributes).filter(attribute =>
          attribute.name !== attachmentDraftAttribute && !isMarkAttributeName("a", attribute.name)
          && !(svg && attribute.localName === "href" && attribute.namespaceURI === "http://www.w3.org/1999/xlink"))
        const wrapper = attributes.length ? document.createElementNS(anchor.namespaceURI,
          svg ? this.svgTextRoot(anchor) ? "tspan" : "g" : "span") : null
        const position = (node: Node, offset: number): [Node, number] => {
          if(node === anchor) return wrapper ? [wrapper, offset] : [parent, index + offset]
          if(!wrapper && node === parent && offset > index) return [parent, offset + children.length - 1]
          return [node, offset]
        }
        const start = position(range.startContainer, range.startOffset)
        const finish = position(range.endContainer, range.endOffset)
        const backwards = !range.collapsed && selection.anchorNode === range.endContainer && selection.anchorOffset === range.endOffset
        if(wrapper) {
          for(const attribute of attributes) wrapper.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
          wrapper.append(...children)
          anchor.replaceWith(wrapper)
        }
        else anchor.replaceWith(...children)
        if(backwards) selection.setBaseAndExtent(...finish, ...start)
        else selection.setBaseAndExtent(...start, ...finish)
        this.storedMarks?.delete("a")
        delete this.storedAttributes?.a
      }
      this.editor.postMarkState()
    }
    finally { end() }
  }

  activateAttachment(target = this.attachmentTarget()): AttachmentSelectionState | null {
    if(this.readerMarks && !this.readerMarks().has("attachment")) return null
    if(!target) return null
    const {context, anchor} = target
    if(!target.existing && (anchor || !context.range.collapsed)) {
      const end = this.editor.doc.beginUndoGroup()
      try {
        const link = anchor ?? document.createElement("a")
        link.setAttribute(attachmentDraftAttribute, "")
        if(!anchor) this.wrapAttachmentSelection(context as MarkSelection, link)
      }
      finally { end() }
    }
    const current = this.attachmentTarget()
    if(!current) return null
    const state = this.attachmentState(current)
    this.editor.postMarkState()
    return state
  }

  private wrapAttachmentSelection(context: MarkSelection, link: Element) {
    const {range} = context
    const boundaries = new Map<string, Element>()
    for(const point of [range.startContainer, range.endContainer]) {
      let element = point instanceof Element ? point : point.parentElement
      while(element && element !== range.commonAncestorContainer && element !== context.block) {
        if(element.id) boundaries.set(element.id, element)
        element = element.parentElement
      }
    }
    const fragment = range.extractContents()
    // Range clones partially selected ancestors. Keep their IDs on the originals.
    for(const element of fragment.querySelectorAll("[id]")) {
      if(boundaries.get(element.id)?.isConnected) element.removeAttribute("id")
    }
    link.append(fragment)
    range.insertNode(link)
    this.restoreSelection(context)
  }

  async attach(identity: string, source: AttachmentSource): Promise<boolean> {
    const request = this.attachmentRequest
    const validate = () => {
      if(this.readerMarks && !this.readerMarks().has("attachment")) throw new Error("The selection changed. Open Attachment again.")
      const target = this.attachmentTarget()
      if(!this.isEnabled || !request || request.token !== identity || this.attachmentRequest !== request
        || !target || target.identity !== request.identity || target.href !== request.href)
        throw new Error("The selection changed. Open Attachment again.")
      return target
    }
    validate()
    let file: Blob
    let filename: string
    let href: string | undefined
    if("file" in source && source.file instanceof File) {
      file = source.file
      filename = source.file.name
    }
    else if("mediaId" in source) {
      const media = this.attachmentMedia().find(candidate => candidate.id === source.mediaId)
      if(!media) throw new Error("The media source is no longer available.")
      try {
        const local = this.editor.mediaSourceBlob(media.source)
        if(local) file = local
        else {
          const response = await fetch(media.source, {signal: AbortSignal.timeout(10_000)})
          if(!response.ok) throw new Error()
          if(/^https?:/.test(media.source) && /^attachment(?:\s*;|\s*$)/i.test(response.headers.get("Content-Disposition") ?? "")) {
            href = media.source
            await response.body?.cancel()
          }
          file = href ? new Blob() : await response.blob()
        }
      }
      catch(error) {
        throw new Error("Could not read the media for download. If you have the file, attach it directly.")
      }
      const extension = file.type === "audio/mpeg" ? "mp3" : file.type.match(/^(?:image|audio|video)\/(?:x-)?([\da-z]+)/i)?.[1]
      filename = media.name ?? (extension ? `${media.fallback}.${extension}` : media.fallback)
    }
    else throw new TypeError("Choose a file or media source.")
    if(!href) {
      if(!await this.confirmLargeAttachments([{name: filename, size: file.size}])) return false
      validate()
      href = await this.attachmentFileHref(file)
    }
    const {context, anchor} = validate()
    this.attachmentRequest = null
    const link = anchor ?? document.createElement("a")
    const end = this.editor.doc.beginUndoGroup()
    try {
      link.setAttribute("href", href)
      link.setAttribute("download", filename)
      link.removeAttribute(attachmentDraftAttribute)
      link.removeAttribute("target")
      link.removeAttribute("data-reference")
      link.removeAttribute("data-reference-locator")
      if(!anchor) {
        link.textContent = filename
        context.range.insertNode(link)
      }
      this.clearStoredMarks()
      $.move(link, link.childNodes.length)
      this.editor.postMarkState()
      return true
    }
    finally { end() }
  }

  private async confirmLargeAttachments(files: readonly {name: string, size: number}[]) {
    const large = files.filter(file => file.size > attachmentWarningBytes).map(({name, size}) => ({name, size}))
    if(!large.length) return true
    if(this.attachmentConfirmation || this.editor.isEditingLocked) return false
    if(this.editor.options.reader) return window.confirm(large.map(file => file.name).join("\n") + "\n" + t("Attach large files?"))
    const id = crypto.randomUUID()
    return new Promise<boolean>(resolve => {
      this.attachmentConfirmation = {id, resolve}
      this.editor.postHostMessage({type: attachmentConfirmationEvent, id, files: large})
    })
  }

  private attachmentFileHref(file: Blob) {
    const download = attachmentDownloadBlob(file)
    return this.editor.options.reader ? this.editor.blobDataURL(download) : this.editor.createMediaURL(download)
  }

  async createAttachmentFragment(files: File[]) {
    if(this.readerMarks && !this.readerMarks().has("attachment")) return null
    if(!await this.confirmLargeAttachments(files)) return null
    const fragment = document.createDocumentFragment()
    for(const [index, file] of files.entries()) {
      const link = document.createElement("a")
      link.href = await this.attachmentFileHref(file)
      link.download = file.name
      link.textContent = file.name
      if(index) fragment.append(" ")
      fragment.append(link)
    }
    return fragment
  }

  removeLinkKind(kind: LinkKind): boolean {
    const widget = this.widgetMarkContext()
    if(widget) return kind === "link" && Boolean(widget.state.a) && this.sendWidgetMark(widget, "a", null)
    if(!isLinkKind(kind) || this.editor.isEditingLocked || this.editor.features.math.activeMath) return false
    if(!this.svgContext() && this.hasSpatialElementSelection) return kind === "link" && this.removeMark("a")
    this.clearStoredMarksIfSelectionChanged()
    const current = this.linkSelection(true)
    const draft = this.linkKindDraft
    if(draft && draft.identity === current?.identity) {
      if(draft.kind !== kind) return false
      this.actions.cancelLinkKindDraft({type: "cancelLinkKindDraft", identity: draft.token})
      return true
    }
    if(kind === "popup") return (this.storedPopup || !!this.linkPopupToggle()) && this.togglePopup()
    if(kind === "attachment") {
      const target = this.attachmentTarget()
      if(target?.existing && target.anchor) {
        this.removeLinkAnchor(target.anchor, target.context)
        return true
      }
      return !!this.getAttachmentState() && this.toggleAttachment() === "removed"
    }
    if(!current?.active || current.attachment || linkKindFromAttributes(current.attributes) !== kind) return false
    if(!current.anchor) return this.removeMark("a")
    this.removeLinkAnchor(current.anchor, current.context)
    return true
  }

  /** Choose a link type for the live selection. Keyboard edits commit the destination. */
  selectLinkKind(kind: LinkKind, toggle = false): boolean {
    if(this.readerMarks && !this.readerMarks().has(kind)) return false
    if(!isLinkKind(kind) || this.editor.isEditingLocked || this.editor.features.math.activeMath) return false
    const widget = this.widgetMarkContext()
    if(widget) {
      if(kind !== "link" || !widget.names.includes("a")) return false
      if(toggle && widget.state.a) return this.sendWidgetMark(widget, "a", null)
      this.#widgetLinkDraft = {widget: widget.widget, identity: crypto.randomUUID()}
      this.editor.postMarkState()
      return true
    }
    if(!this.svgContext() && this.hasSpatialElementSelection) {
      if(kind !== "link") return false
      return toggle ? this.toggleMark("a") : this.addMark("a")
    }
    this.clearStoredMarksIfSelectionChanged()
    if(this.svgContext() && kind !== "link" && kind !== "cross-reference") return false

    const popup = this.linkPopupToggle()
    if(kind === "popup") {
      if(this.selectionInPopupContent()) return false
      if(popup) {
        if(this.linkKindDraft && this.linkKindDraft.identity === this.linkSelection(true)?.identity) {
          this.linkKindDraft = null
          this.editor.postMarkState()
          return true
        }
        return toggle ? this.togglePopup() : true
      }
      const link = this.linkSelection(true)?.anchor
      const selection = document.getSelection()
      if(link instanceof HTMLAnchorElement && selection?.anchorNode && selection.focusNode) {
        const {anchorNode, anchorOffset, focusNode, focusOffset} = selection
        const range = document.createRange()
        range.selectNode(link)
        selection.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset)
        if(this.insertPopup(link)) return true
        selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
        return false
      }
      const caret = this.getCaret()
      if(caret && this.effectiveCaretMarks(caret).has("a")) this.setStoredMark("a", false, caret)
      this.linkKindDraft = null
      this.attachmentRequest = null
      return this.togglePopup()
    }

    if(this.storedPopup) this.storedPopup = false
    if(popup ? this.allowedMarksAt(popup.parentNode)?.includes("a") === false : !this.isMarkAllowed("a")) return false
    if(kind === "attachment") {
      if(popup) {
        const end = this.editor.doc.beginUndoGroup()
        try {
          if(!this.replacePopupWithLink(popup)) return false
          this.linkKindDraft = null
          return !!this.activateAttachment()
        }
        finally { end() }
      }
      const target = this.attachmentTarget()
      if(!target) return false
      const switching = this.linkKindDraft && this.linkKindDraft.identity === this.linkSelection(true)?.identity
      this.linkKindDraft = null
      return !!(toggle && !switching ? this.toggleAttachment() : this.activateAttachment(target))
    }

    const current = this.linkSelection(true)
    if(!current) {
      const context = kind === "link" && toggle ? this.getSelection() : null
      if(!context) return false
      const anchors = this.markElementsForSelection(context, "a")
      if(anchors.some(anchor => anchor.matches(attachmentMark) || anchor.hasAttribute("data-reference")
        || anchor.getAttribute("href")?.startsWith("#"))) return false
      return (!anchors.length || this.getState().marks.includes("a")) && this.toggleMark("a")
    }
    const {active} = current
    const currentKind = current.attachment ? "attachment" : linkKindFromAttributes(current.attributes, current.href)
    const pending = this.linkKindDraft?.identity === current.identity
    if(toggle && !pending && !popup && (active ? currentKind === kind : kind === "link")) {
      this.linkKindDraft = null
      return this.toggleMark("a")
    }
    this.attachmentRequest = null
    if(active && currentKind === kind) this.linkKindDraft = null
    else if(this.linkKindDraft?.identity !== current.identity || this.linkKindDraft.kind !== kind)
      this.linkKindDraft = {identity: current.identity, token: crypto.randomUUID(), kind}
    this.editor.postMarkState()
    return true
  }

  /** Apply a complete keyboard edit against the current selection, atomically. */
  editLink(edit: LinkEdit): boolean {
    if(this.editor.isEditingLocked) return false
    if(!isLinkEdit(edit)) throw new TypeError("Invalid link edit")
    const widget = this.widgetMarkContext()
    if(widget) {
      const href = edit.href.trim() ? normalizeLinkHref(edit.href) : null
      if((edit.kind && edit.kind !== "link") || edit.identity !== this.getLinkState()?.identity || edit.href.trim() && !href) return false
      const handled = this.sendWidgetMark(widget, "a", href)
      if(this.#widgetLinkDraft) {
        this.#widgetLinkDraft = null
        this.editor.postMarkState()
      }
      return handled
    }
    const state = this.getLinkState()
    if(!state || state.identity !== edit.identity) throw new Error("The selected link changed. Select it again before applying.")
    if(this.readerMarks && !this.readerMarks().has(state.kind ?? "link")) return false
    if(edit.kind && edit.kind !== state.kind) throw new Error("The link type changed. Select it again before applying.")
    const draft = this.linkKindDraft
    const selection = this.linkSelection(!!draft)
    if(!selection) return false
    if(draft && (selection.popup ? this.allowedMarksAt(selection.popup.parentNode)?.includes("a") === false : !this.isMarkAllowed("a"))) return false
    const attributes = {...edit.attributes}
    if(edit.kind) {
      attributes.download = null
      if(edit.kind !== "citation") {
        attributes["data-reference"] = null
        attributes["data-reference-locator"] = null
      }
      if(edit.kind === "cross-reference") attributes.target = null
    }
    if(!state.href && !state.attributes.target && !Object.hasOwn(attributes, "target")) {
      attributes.target = "_blank"
      attributes.rel = [...new Set([...(attributes.rel ?? "").split(/\s+/).filter(Boolean), "noopener", "noreferrer"])].join(" ")
    }
    let href = edit.href.trim()
    if(attributes["data-reference"] && !parseReference(attributes["data-reference"]))
      throw new TypeError("Enter a title for the reference.")
    // Choosing an existing source reuses its metadata, without a bibliography model.
    const source = collectReferences(document.body).find(reference => reference.href === href)
    if(!edit.kind && href.startsWith("#") && source && !attributes["data-reference"]) {
      if(source.conflict) throw new Error("This reference has conflicting metadata. Edit its citations first.")
      attributes["data-reference"] = JSON.stringify(source.data)
    }
    const isReference = !!attributes["data-reference"]
    if(edit.kind === "citation" && !isReference) throw new TypeError("Choose or enter a citation.")
    if(edit.kind === "cross-reference" && !href.startsWith("#")) throw new TypeError("Choose a document target.")
    if(edit.kind === "link" && href.startsWith("#") && !selection.svg) throw new TypeError("Use Cross Reference to link to a document target.")
    if(isReference && !state.referenceAllowed) throw new Error("References require an HTML link.")
    if(!href && isReference) href = this.referenceHref()
    if(!href) throw new TypeError("Choose a document target or enter a web address.")
    const normalized = normalizeLinkHref(href)
    if(normalized === null) throw new TypeError("Enter a valid web address.")
    href = normalized
    if(href.startsWith("#") && !isReference) {
      if(edit.kind === "cross-reference" && !state.targets.some(target => target.href === href))
        throw new Error("The document target is no longer available.")
      let id: string
      try { id = decodeURIComponent(href.slice(1)) } catch { throw new TypeError("Choose a valid document target.") }
      const target = document.getElementById(id)
      if(!target || !document.body.contains(target)) throw new Error("The document target no longer exists.")
    }
    const endUndoGroup = this.editor.doc?.beginUndoGroup()
    this.editingLink = true
    try {
      if(draft) {
        if(selection.popup) {
          if(!this.replacePopupWithLink(selection.popup)) return false
        }
        else if(!selection.svg && !selection.anchor && !selection.context.range.collapsed) {
          this.wrapAttachmentSelection(selection.context as MarkSelection, document.createElement("a"))
        }
        else if(!this.getState().marks.includes("a")) {
          if(!this.addMark("a")) return false
        }
        selection.anchor?.removeAttribute(attachmentDraftAttribute)
        this.linkKindDraft = null
      }
      this.setMarkAttribute("a", "href", href)
      for(const [name, value] of Object.entries(attributes)) this.setMarkAttribute("a", name, value)
    } finally { this.editingLink = false; endUndoGroup?.() }
    this.editor.postMarkState()
    return true
  }

  /** Structured state for the ruby element resolved from the current live selection. */
  getRubyState(): RubyState {
    if(this.widgetMarkContext()) return emptyRubyState
    const spatial = this.spatialMarkRuns()
    const ruby = this.selectedRuby()
    const context = this.getSelection()
    if(!ruby) return {
      active: false,
      canCreate: spatial ? spatial.some(run => this.spatialMarkAllowed(run, "ruby")) : !!context && !this.selectionContainsRuby(context),
      base: spatial ? spatial.map(run => run.text.map(node => node.data).join("")).join("\n") : context?.range.toString() ?? "",
      annotations: [],
      fallbacks: [],
    }

    const component = (node: ChildNode, index: number): RubyComponentState => ({
      index,
      text: node.textContent ?? "",
      hasMarkup: node instanceof Element && node.children.length > 0,
    })
    const children = Array.from(ruby.childNodes)
    const annotations = children.flatMap((node, index) =>
      node instanceof HTMLElement && node.localName === "rt" ? [component(node, index)] : [],
    )
    const fallbacks = children.flatMap((node, index) =>
      node instanceof HTMLElement && node.localName === "rp" ? [component(node, index)] : [],
    )
    const base = children
      .filter(node => !(node instanceof HTMLElement) || node.localName !== "rt" && node.localName !== "rp")
      .map(node => node instanceof Element || node instanceof Text ? node.textContent ?? "" : "")
      .join("")
    return {active: true, canCreate: false, base, annotations, fallbacks}
  }

  /** Popup Content is a separate editing flow and cannot contain another Popup. */
  private selectionInPopupContent() {
    const selection = document.getSelection()
    return !!(popupContentAncestor($.selectedElement ?? null)
      || popupContentAncestor(selection?.anchorNode ?? null)
      || popupContentAncestor(selection?.focusNode ?? null))
  }

  /** Resolve a popup whose toggle or content holds the live selection. */
  private selectedPopupToggle(): Element | null {
    const selected = $.selectedElement
    if(selected && popupElementRole(selected) === "toggle") return selected
    if(selected && popupElementRole(selected) === "content") return popupDisplayToggle(selected)
    const selection = document.getSelection()
    if(!selection?.anchorNode || !selection.focusNode) return null
    const toggleAt = (node: Node) => {
      const element = node instanceof Element ? node : node.parentElement
      const toggle = element?.closest(".ww-popup button[popovertarget]")
      if(toggle && popupElementRole(toggle) === "toggle") return toggle
      const content = element?.closest("[popover]")
      return content && popupElementRole(content) === "content" ? popupDisplayToggle(content) : null
    }
    const anchor = toggleAt(selection.anchorNode)
    return anchor && anchor === toggleAt(selection.focusNode) ? anchor : null
  }

  private linkPopupToggle() {
    const popup = this.selectedPopupToggle()
    const selection = document.getSelection()
    return popup && ($.selectedElement === popup || !!selection?.anchorNode && !!selection.focusNode
      && popup.contains(selection.anchorNode) && popup.contains(selection.focusNode)) ? popup : null
  }

  /** Replace the linked popup while retaining its label and unrelated wrapper attributes. */
  private replacePopupWithLink(toggle: Element) {
    const content = popupContentForToggle(toggle)
    const wrapper = toggle.closest(".ww-popup")
    if(!content || !wrapper || !toggle.isConnected) return false
    const link = document.createElement("a")
    for(const attribute of Array.from(toggle.attributes)) {
      if(!["type", "popovertarget", "popovertargetaction"].includes(attribute.name))
        link.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
    }
    link.style.removeProperty("anchor-name")
    if(!link.style.cssText) link.removeAttribute("style")
    link.append(...toggle.childNodes)
    toggle.replaceWith(link)
    content.remove()
    wrapper.classList.remove("ww-popup")
    if(!wrapper.classList.length) wrapper.removeAttribute("class")
    if(!wrapper.attributes.length && wrapper.childNodes.length === 1 && wrapper.firstChild === link) wrapper.replaceWith(link)
    $.selectRange(link, 0, link, link.childNodes.length)
    return true
  }

  togglePopup(): boolean {
    if(this.readerMarks && !this.readerMarks().has("popup")) return false
    if(this.widgetMarkContext()) return false
    if(this.editor.isEditingLocked) return false
    this.clearStoredMarksIfSelectionChanged()
    const toggle = this.selectedPopupToggle()
    if(!toggle) {
      const caret = this.getCaret()
      if(caret) {
        if(!this.storedPopup && this.effectiveCaretMarks(caret).has("a")) return false
        this.storedPopup = !this.storedPopup
        this.storeSelection(caret.selection)
        this.editor.postMarkState()
        return true
      }
      return this.insertPopup()
    }
    const content = popupContentForToggle(toggle)
    if(!content) return false
    let block: Element | null = toggle.parentElement
    while(block && block !== document.body && !this.editor.schema.isBlock(block)) block = block.parentElement
    const start = block && textOffsetIn(block, toggle, 0)
    const length = toggle.textContent?.length ?? 0
    this.editor.features.selection.selectElement(content)
    if($.selectedElement !== content) return false
    this.editor.features.manipulation.delete()
    if(toggle.isConnected || content.isConnected) return false
    if(block?.isConnected && start !== null && start !== undefined && length) {
      const [startNode, startOffset] = textPointAtOffset(block, start, undefined, "forward")
      const [endNode, endOffset] = textPointAtOffset(block, start + length)
      $.selectRange(startNode, startOffset, endNode, endOffset)
    }
    this.editor.postMarkState()
    return true
  }

  /** Turn one live, contiguous phrasing selection into a native popup toggle. */
  insertPopup(replaceLink?: HTMLAnchorElement): boolean {
    if(this.readerMarks && !this.readerMarks().has("popup")) return false
    if(this.editor.isEditingLocked || this.widgetMarkContext()) return false
    if(this.selectionInPopupContent()) return false
    const context = this.getSelection()
    if(!context || context.split || context.block.namespaceURI !== "http://www.w3.org/1999/xhtml") return false
    for(const node of [context.range.startContainer, context.range.endContainer]) {
      const element = node instanceof Element ? node : node.parentElement
      if(!element?.isConnected || element.closest("a, button, input, select, textarea, [popover], .ww-popup, [contenteditable='false']")
        || atomicEditingContainer(element, this.editor.schema)) return false
    }
    const fragment = context.range.cloneContents()
    if(replaceLink) {
      const clone = fragment.firstChild
      if(!replaceLink.isConnected || !(clone instanceof HTMLAnchorElement) || clone !== fragment.lastChild) return false
      clone.replaceWith(...clone.childNodes)
    }
    if(Array.from(fragment.querySelectorAll("*")).some(element =>
      element.namespaceURI !== "http://www.w3.org/1999/xhtml" || element.localName.includes("-") || element.hasAttribute("is")
      || element.matches("a, button, input, select, textarea, [popover], [contenteditable='false']")
      || !this.editor.schema.isPhrasing(element))) return false
    let id = `popup-${crypto.randomUUID()}`
    while(document.getElementById(id)) id = `popup-${crypto.randomUUID()}`
    const wrapper = document.createElement("span")
    if(replaceLink) for(const attribute of Array.from(replaceLink.attributes)) {
      if(attribute.name !== attachmentDraftAttribute && !isMarkAttributeName("a", attribute.name))
        wrapper.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
    }
    wrapper.classList.add("ww-popup")
    const button = document.createElement("button")
    button.type = "button"
    button.setAttribute("popovertarget", id)
    button.style.setProperty("anchor-name", `--${id}`)
    // A reader may own just this paragraph. Keep both halves of the popup
    // inside it and use phrasing content so an HTML round trip preserves it.
    const inline = !!this.editor.options.reader
    const popup = document.createElement(inline ? "span" : "div")
    if(!inline) popup.className = "ww-popup-content"
    popup.id = id
    popup.setAttribute("role", "dialog")
    popup.setAttribute("popover", "auto")
    popup.style.setProperty("position-anchor", `--${id}`)
    popup.append(document.createElement(inline ? "br" : "p"))
    const end = this.editor.doc.beginUndoGroup()
    try {
      wrapper.append(button)
      if(replaceLink) {
        button.append(...replaceLink.childNodes)
        replaceLink.replaceWith(wrapper)
      }
      else {
        button.append(context.range.extractContents())
        context.range.insertNode(wrapper)
      }
      if(inline) {
        wrapper.append(popup)
        popup.showPopover?.()
      }
      else if(context.block.matches("td, th, caption")) context.block.append(popup)
      else context.block.after(popup)
      $.move(inline ? popup : popup.firstChild!, 0)
      this.editor.postMarkState()
      return true
    }
    finally { end() }
  }

  /** Wraps the selected phrasing DOM as one ruby base and appends its first annotation. */
  createRuby(annotation = "", fallback = false): boolean {
    if(typeof annotation !== "string" || typeof fallback !== "boolean") return false
    const spatial = this.spatialMarkRuns()
    if(spatial) return this.editSpatialMarks(spatial, run => this.wrapSpatialMark(run, "ruby", annotation, fallback))
    const context = this.getSelection()
    if(!context || this.selectionContainsRuby(context)) return false
    if(context.split) return this.acrossTextRanges(context, () => this.createRuby(annotation, fallback))

    const ruby = document.createElement("ruby")
    const boundaryAncestors = new Set<Element>()
    for(const point of [context.range.startContainer, context.range.endContainer]) {
      let ancestor = point instanceof Element ? point : point.parentElement
      while(ancestor && ancestor !== context.block) {
        boundaryAncestors.add(ancestor)
        ancestor = ancestor.parentElement
      }
    }
    ruby.append(context.range.extractContents())
    this.appendRubyAnnotation(ruby, annotation, fallback)
    context.range.insertNode(ruby)
    boundaryAncestors.forEach(element => {
      if(element.isConnected && !element.textContent && !element.children.length) element.remove()
    })
    context.block.normalize()
    this.restoreSelection(context)
    this.editor.postMarkState()
    return true
  }

  private appendRubyAnnotation(ruby: HTMLElement, annotation: string, fallback: boolean) {
    const rt = document.createElement("rt")
    rt.textContent = annotation
    if(fallback) {
      const open = document.createElement("rp")
      open.textContent = "("
      ruby.append(open)
    }
    ruby.append(rt)
    if(fallback) {
      const close = document.createElement("rp")
      close.textContent = ")"
      ruby.append(close)
    }
  }

  /** Replaces the text of one guarded direct rt/rp child, leaving all other ruby DOM untouched. */
  setRubyComponent(type: "rt" | "rp", index: number, expected: string, value: string) {
    if(!Number.isInteger(index) || index < 0 || typeof expected !== "string" || typeof value !== "string") return false
    const ruby = this.selectedRuby()
    if(!ruby) return false
    const component = ruby.childNodes.item(index)
    if(!(component instanceof HTMLElement)
      || component.parentElement !== ruby
      || component.localName !== type
      || component.textContent !== expected
      || component.textContent === value && component.children.length === 0) return false

    const selectionWasInside = this.selectionInside(component)
    component.replaceChildren(document.createTextNode(value))
    if(selectionWasInside) this.selectRubyBase(ruby)
    this.editor.postMarkState()
    return true
  }

  addRubyAnnotation(value = "") {
    if(typeof value !== "string") return false
    const ruby = this.selectedRuby()
    if(!ruby) return false
    const annotation = document.createElement("rt")
    annotation.textContent = value
    const children = Array.from(ruby.children)
    const lastAnnotation = [...children].reverse().find(element => element.localName === "rt")
    const closingFallback = lastAnnotation
      ? children.slice(children.indexOf(lastAnnotation) + 1).find(element => element.localName === "rp")
      : undefined
    ruby.insertBefore(annotation, closingFallback ?? null)
    this.editor.postMarkState()
    return true
  }

  removeRubyAnnotation(index: number, expected: string) {
    if(!Number.isInteger(index) || index < 0 || typeof expected !== "string") return false
    const ruby = this.selectedRuby()
    if(!ruby) return false
    const annotation = ruby.childNodes.item(index)
    if(!(annotation instanceof HTMLElement)
      || annotation.parentElement !== ruby
      || annotation.localName !== "rt"
      || annotation.textContent !== expected) return false
    if(Array.from(ruby.children).filter(element => element.localName === "rt").length === 1) {
      return this.removeRuby()
    }
    const selectionWasInside = this.selectionInside(annotation)
    annotation.remove()
    if(selectionWasInside) this.selectRubyBase(ruby)
    this.editor.postMarkState()
    return true
  }

  addRubyFallback() {
    const ruby = this.selectedRuby()
    if(!ruby || Array.from(ruby.children).some(element => element.localName === "rp")) return false
    const annotations = Array.from(ruby.children).filter(element => element.localName === "rt")
    if(!annotations.length) return false
    const open = document.createElement("rp")
    const close = document.createElement("rp")
    open.textContent = "("
    close.textContent = ")"
    ruby.insertBefore(open, annotations[0])
    annotations.at(-1)!.after(close)
    this.editor.postMarkState()
    return true
  }

  removeRubyFallback() {
    const ruby = this.selectedRuby()
    if(!ruby) return false
    const fallbacks = Array.from(ruby.children).filter(element => element.localName === "rp")
    if(!fallbacks.length) return false
    const selectionWasInside = fallbacks.some(element => this.selectionInside(element))
    fallbacks.forEach(element => element.remove())
    if(selectionWasInside) this.selectRubyBase(ruby)
    this.editor.postMarkState()
    return true
  }

  /** Removes ruby semantics while preserving the authored base subtree exactly. */
  removeRuby() {
    const spatial = this.spatialMarkRuns()
    if(spatial) return this.editSpatialMarks(spatial, run => this.unwrapSpatialMarks(run, element => element.localName === "ruby"))
    const ruby = this.selectedRuby()
    if(!ruby) {
      const context = this.getSelection()
      if(!context) return false
      const rubies = new Set(context.text.flatMap(({node}) => this.rubyAt(node) ?? []))
      if(!rubies.size) return false
      const {anchorNode, anchorOffset, focusNode, focusOffset} = context.selection
      const endUndoGroup = this.editor.doc?.beginUndoGroup()
      try {
        for(const element of rubies) {
          element.replaceWith(...Array.from(element.childNodes).filter(node =>
            !(node instanceof HTMLElement) || node.localName !== "rt" && node.localName !== "rp",
          ))
        }
        if(anchorNode?.isConnected && focusNode?.isConnected)
          context.selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
        else this.restoreSelection(context)
      }
      finally { endUndoGroup?.() }
      this.editor.postMarkState()
      return true
    }
    if(!ruby.parentNode) return false
    const base = Array.from(ruby.childNodes).filter(node =>
      !(node instanceof HTMLElement) || node.localName !== "rt" && node.localName !== "rp",
    )
    const parent = ruby.parentNode
    const offset = Array.prototype.indexOf.call(parent.childNodes, ruby) as number
    ruby.replaceWith(...base)
    const selection = document.getSelection()
    if(selection) {
      if(base.length) {
        this.selectNodes(base)
      }
      else {
        const range = document.createRange()
        range.setStart(parent, offset)
        range.collapse(true)
        selection.removeAllRanges()
        selection.addRange(range)
      }
    }
    this.editor.postMarkState()
    return true
  }

  addMark(mark: MarkName): boolean {
    const widget = this.widgetMarkContext()
    if(widget) return !widget.state[mark] && this.sendWidgetMark(widget, mark)
    const svg = this.svgContext()
    if(svg) return this.setSVGMark(svg, mark, true)
    if(this.editor.features.math.activeMath) return this.editor.features.math.formatMark(mark, true)
    this.assertMark(mark)
    const spatial = this.spatialMarkRuns()
    if(spatial) return this.editSpatialMarks(spatial, run => this.wrapSpatialMark(run, mark))
    if(!this.isMarkAllowed(mark)) return false
    if(mark === "ruby") return this.createRuby("", false)
    const caret = this.getCaret()
    if(caret) return this.setStoredMark(mark, true, caret)
    if(this.getState().marks.includes(mark)) return false
    const context = this.getSelection()
    if(!context) return false
    if(context.split) return this.acrossTextRanges(context, () => this.addMark(mark))
    const wrappers: Element[] = []
    for(const slice of [...context.text].reverse()) {
      let selected = slice.node
      if(slice.end < selected.length) selected.splitText(slice.end)
      if(slice.start > 0) selected = selected.splitText(slice.start)

      const wrapper = document.createElement(mark)
      if(mark === "bdo") wrapper.setAttribute("dir", "ltr")
      selected.parentNode!.insertBefore(wrapper, selected)
      wrapper.append(selected)
      wrappers.push(wrapper)
    }
    wrappers.forEach(wrapper => this.mergeEquivalentSiblings(wrapper))
    context.block.normalize()
    this.restoreSelection(context)
    this.editor.postMarkState()
    return true
  }

  removeMark(mark: MarkName): boolean {
    const widget = this.widgetMarkContext()
    if(widget) return Boolean(widget.state[mark]) && this.sendWidgetMark(widget, mark, mark === "a" ? null : undefined)
    const svg = this.svgContext()
    if(svg) return this.setSVGMark(svg, mark, false)
    if(this.editor.features.math.activeMath) return this.editor.features.math.formatMark(mark, false)
    this.assertMark(mark)
    const spatial = this.spatialMarkRuns()
    if(spatial) return this.editSpatialMarks(spatial, run => this.unwrapSpatialMarks(run, element => this.semanticMarkName(element) === mark))
    if(mark === "ruby") return this.removeRuby()
    const caret = this.getCaret()
    if(caret) return this.setStoredMark(mark, false, caret)
    if(!this.getState().marks.includes(mark)) return false
    return this.removeMatching(element => this.semanticMarkName(element) === mark)
  }

  toggleMark(mark: MarkName) {
    const widget = this.widgetMarkContext()
    if(widget) return this.sendWidgetMark(widget, mark)
    const svg = this.svgContext()
    if(svg) return this.setSVGMark(svg, mark)
    if(this.editor.features.math.activeMath) return this.editor.features.math.formatMark(mark)
    this.assertMark(mark)
    if(this.hasSpatialElementSelection) return this.getState().marks.includes(mark) ? this.removeMark(mark) : this.addMark(mark)
    if(mark === "ruby") return this.selectedRuby() || this.getState().marks.includes("ruby") ? this.removeRuby() : this.isMarkAllowed(mark) && this.createRuby("", false)
    const caret = this.getCaret()
    if(caret) {
      const marks = this.effectiveCaretMarks(caret)
      return this.setStoredMark(mark, !marks.has(mark), caret)
    }
    const state = this.getState()
    if(!state.canMark) return false
    return state.marks.includes(mark)? this.removeMark(mark): this.addMark(mark)
  }

  /** Toggles all exact tag variants represented by one merged drawer control. */
  toggleMarkGroup(mark: MarkName) {
    const widget = this.widgetMarkContext()
    if(widget) return this.sendWidgetMark(widget, mark)
    const svg = this.svgContext()
    if(svg) return this.setSVGMark(svg, mark)
    if(this.editor.features.math.activeMath) return this.editor.features.math.formatMark(mark)
    this.assertMark(mark)
    const group = mergedMarkGroupFor(mark)
    if(!group || group.primary !== mark) throw new TypeError(`'${mark}' is not a primary merged mark`)

    const caret = this.getCaret()
    if(caret) {
      const marks = this.effectiveCaretMarks(caret)
      const active = group.members.some(member => marks.has(member))
      group.members.forEach(member => marks.delete(member))
      if(!active) marks.add(group.primary)
      this.storeMarks(marks, caret.selection)
      this.editor.postMarkState()
      return true
    }

    const state = this.getState()
    if(!state.canMark) return false
    return group.members.some(member => state.marks.includes(member))
      ? this.removeMatching(element => this.elementIsGroupMember(element, group.members))
      : this.addMark(group.primary)
  }

  /** Sets all exact mark tags represented by one drawer group. */
  setMarkGroup(primary: MarkName, marks: MarkName[]) {
    if(this.widgetMarkContext()) return false
    const svg = this.svgContext()
    if(svg) return this.setSVGMark(svg, primary, marks.length > 0)
    if(this.editor.features.math.activeMath) return this.editor.features.math.formatMark(primary, marks.length > 0)
    this.assertMark(primary)
    const group = mergedMarkGroupFor(primary)
    if(!group || group.primary !== primary) {
      throw new TypeError(`'${primary}' is not a primary merged mark`)
    }
    const selected = [...new Set(marks)]
    selected.forEach(mark => {
      this.assertMark(mark)
      if(!group.members.includes(mark)) {
        throw new TypeError(`'${mark}' is not a variant of '${primary}'`)
      }
    })

    const caret = this.getCaret()
    if(caret) {
      const current = this.effectiveCaretMarks(caret)
      const next = new Set([...current].filter(mark => !group.members.includes(mark)))
      selected.forEach(mark => next.add(mark))
      if(next.size === current.size && [...next].every(mark => current.has(mark))) return false
      this.storeMarks(next, caret.selection)
      this.editor.postMarkState()
      return true
    }

    const state = this.getState()
    if(!state.canMark) return false
    const active = group.members.filter(mark => state.marks.includes(mark))
    if(active.length === selected.length && active.every(mark => selected.includes(mark))) return false
    if(active.length) this.removeMatching(element => this.elementIsGroupMember(element, group.members))
    selected.forEach(mark => this.addMark(mark))
    return true
  }

  /** Replaces a merged mark's exact HTML tag while preserving the selected text. */
  setMarkType(primary: MarkName, mark: MarkName) {
    if(this.widgetMarkContext()) return false
    const svg = this.svgContext()
    if(svg) return this.setSVGMark(svg, primary, true)
    if(this.editor.features.math.activeMath) return this.editor.features.math.formatMark(primary, true)
    this.assertMark(primary)
    this.assertMark(mark)
    const group = mergedMarkGroupFor(primary)
    if(!group || group.primary !== primary || !group.members.includes(mark)) {
      throw new TypeError(`'${mark}' is not a variant of '${primary}'`)
    }

    const caret = this.getCaret()
    if(caret) {
      const marks = this.effectiveCaretMarks(caret)
      if(marks.has(mark) && !group.members.some(member => member !== mark && marks.has(member))) return false
      group.members.forEach(member => marks.delete(member))
      marks.add(mark)
      this.storeMarks(marks, caret.selection)
      this.editor.postMarkState()
      return true
    }

    const state = this.getState()
    if(!state.canMark) return false
    const activeMembers = group.members.filter(member => state.marks.includes(member))
    if(activeMembers.length === 1 && activeMembers[0] === mark) return false
    if(activeMembers.length) {
      this.removeMatching(element => this.elementIsGroupMember(element, group.members))
    }
    return this.addMark(mark)
  }

  /** Sets or removes one supported element-specific attribute on active mark wrappers.
   * An empty download value enables downloads without a filename; null removes it. */
  setMarkAttribute(mark: MarkName, attribute: string, value: string | null): boolean {
    const widget = this.widgetMarkContext()
    if(widget) {
      if(mark !== "a" || attribute !== "href") return false
      const href = value ? normalizeLinkHref(value) : null
      return (!value || !!href) && this.sendWidgetMark(widget, "a", href)
    }
    if(mark === "a" && attribute === "data-reference" && value) {
      const reference = parseReference(value)
      if(!reference) throw new TypeError("References require CSL-JSON with a title and type")
      value = JSON.stringify(reference)
    }
    const svg = this.svgContext()
    if(svg) {
      if(attribute.startsWith("data-reference")) return false
      if(mark !== "a" || !isMarkAttributeName(mark, attribute)) return false
      const state = this.svgState(svg)
      if(!state.marks.includes("a")) return false
      const attributes = {...state.attributes.a}
      if(value !== null && (value || attribute === "download")) attributes[attribute] = value
      else delete attributes[attribute]
      if(svg.range.collapsed) {
        this.storeAttributes({a: attributes}, svg.selection)
        if(!this.editingLink) this.editor.postMarkState()
        return true
      }
      for(const slice of [...svg.text].reverse()) {
        const current = this.svgValues(slice.node).attributes.a ?? {}
        const next = {...current}
        if(value !== null && (value || attribute === "download")) next[attribute] = value
        else delete next[attribute]
        this.editSVG({...svg, text: [slice]}, {}, next)
      }
      return svg.text.length > 0
    }
    this.assertMark(mark)
    if(!isMarkAttributeName(mark, attribute)) {
      throw new TypeError(`Unsupported attribute '${attribute}' for mark '${mark}'`)
    }
    const option = markAttributeOptionsFor(mark).find(candidate => candidate.name === attribute)
    if(value && option?.options && !option.options.some(candidate => candidate.value === value)) {
      throw new TypeError(`Unsupported value '${value}' for ${mark} ${attribute}`)
    }

    const caret = this.getCaret()
    if(caret) {
      const element = this.markElementAt(caret.range.startContainer, caret.block, mark)
      if(element) {
        if(attribute !== "data-reference" && (attribute === "download" ? element.getAttribute(attribute) : element.getAttribute(attribute) ?? "") === value) return false
        this.applyMarkAttribute(element, attribute, value)
      }
      else {
        const marks = this.effectiveCaretMarks(caret)
        if(!marks.has(mark)) return false
        const attributes = this.effectiveCaretAttributes(caret)
        const markAttributes = {...(attributes[mark] ?? {})}
        if(value !== null && (value || attribute === "download")) markAttributes[attribute] = value
        else delete markAttributes[attribute]
        if(mark === "a" && attribute === "data-reference" && value && !markAttributes.href)
          markAttributes.href = this.referenceHref()
        if(Object.keys(markAttributes).length) attributes[mark] = markAttributes
        else delete attributes[mark]
        this.storeAttributes(attributes, caret.selection)
      }
      if(!this.editingLink) this.editor.postMarkState()
      return true
    }

    const spatial = this.spatialMarkRuns()
    const context = spatial ? null : this.getSelection()
    if(!context && !spatial) return false
    const elements = spatial ? this.spatialMarkElements(spatial, mark) : this.markElementsForSelection(context!, mark)
    if(!elements.length) return false
    if(attribute !== "data-reference" && elements.every(element => (attribute === "download" ? element.getAttribute(attribute) : element.getAttribute(attribute) ?? "") === value)) return false
    elements.forEach(element => this.applyMarkAttribute(element, attribute, value))
    if(context) this.restoreSelection(context)
    if(!this.editingLink) this.editor.postMarkState()
    return true
  }

  /** Sets one inline CSS property on span marks, or removes it for the default option. */
  setStyleMark(property: StyleMarkName, value: string, fontStylesheet?: string): boolean {
    if(this.readerMarks && !this.readerMarks().has(property)) return false
    const widget = this.widgetMarkContext()
    if(widget) {
      if(property === "font-family" && !fontFamilyOptions.some(option => option.value === value)) return false
      const normalized = this.normalizeStyleValue(property, value)
      return (!value.trim() || !!normalized) && this.sendWidgetMark(widget, property, normalized || null)
    }
    if(property === "font-family" && this.editor.features.math.activeMath
      && !mathFontOptions.some(option => option.value === value)) return false
    const normalizedValue = property === "font-family" ? fontWithFallback(value) : value
    const changed = this.applyStyleMark(property, normalizedValue)
    if(property === "font-family") {
      const family = fontStylesheet && fontStylesheetFamily(fontStylesheet)
      if(family && fontFamilies(value)[0] === family
        && (changed || this.getStyleState()[property] === this.normalizeStyleValue(property, normalizedValue))) {
        const stylesheet = mergeEmbeddedFonts(this.fontResources.get(family), fontStylesheet!)
        this.fontResources.set(family, stylesheet)
        for(const link of document.head.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"][href]')) {
          if(link.href !== stylesheet && fontStylesheetFamily(link.href) === family) link.href = stylesheet
        }
        this.syncFonts(normalizedValue)
      }
      else this.syncFonts()
    }
    return changed
  }

  private syncFonts(selectedFont?: string) {
    this.clearStoredMarksIfSelectionChanged()
    const pending = this.storedSelection?.anchorNode.isConnected && this.storedSelection.focusNode.isConnected
      ? this.storedStyles?.["font-family"] : ""
    syncFontResources(document, this.fontResources, pending, selectedFont)
  }

  private applyStyleMark(property: StyleMarkName, value: string): boolean {
    this.assertStyleMark(property)
    const normalizedValue = this.normalizeStyleValue(property, value)
    const svg = this.svgContext()
    if(!svg && !this.editor.features.math.activeMath) {
      const spatial = this.spatialMarkRuns()
      if(spatial) return this.editSpatialMarks(spatial, run => this.styleSpatialRun(run, property, normalizedValue))
    }
    if(normalizedValue && !this.isMarkAllowed("span")) return false
    if(svg) {
      if(svg.range.collapsed) {
        const styles = {...this.svgState(svg).styles}
        if(normalizedValue) styles[property] = normalizedValue
        else delete styles[property]
        this.storeStyles(styles, svg.selection)
        this.editor.postMarkState()
        return true
      }
      return this.editSVG(svg, {[property === "color" ? "fill" : property]: normalizedValue})
    }
    if(this.editor.features.math.activeMath) return this.editor.features.math.setFormatting(property, normalizedValue)
    const caret = this.getCaret()
    if(caret) return this.setStoredStyle(property, normalizedValue, caret)

    const context = this.getSelection()
    if(!context) return false
    if(context.split) return this.acrossTextRanges(context, () => this.applyStyleMark(property, value))
    const currentValues = context.text.map(({node}) => this.stylesAt(node, context.block)[property] ?? "")
    if(currentValues.every(current => current === normalizedValue)) return false

    const boundary = document.createElement("span")
    boundary.append(context.range.extractContents())
    context.range.insertNode(boundary)

    // Lift the selection out of style spans so their other properties survive.
    // Color also belongs outside <u>, where the underline can inherit it.
    const liftUnderline = property === "color" && !!normalizedValue
    while(true) {
      let target = boundary.parentElement
      while(target && target !== context.block && !isStyleMarkSpan(target)
        && !(liftUnderline && target instanceof HTMLElement && target.localName === "u" && !target.style.color)) {
        target = target.parentElement
      }
      if(!target || target === context.block) break

      while(boundary.parentElement && boundary.parentElement !== target) {
        this.promoteBoundary(boundary, true)
      }
      if(boundary.parentElement === target) this.promoteBoundary(boundary, true)
    }

    const styledDescendants = Array.from(boundary.querySelectorAll<HTMLElement>("span[style]")).reverse()
    for(const span of styledDescendants) {
      span.style.removeProperty(property)
      this.removeEmptyStyleSpan(span)
    }

    if(normalizedValue) this.applyStyleToBoundary(boundary, property, normalizedValue)
    boundary.replaceWith(...Array.from(boundary.childNodes))
    context.block.normalize()
    this.mergeStyleSpans(context.block)
    context.block.normalize()
    this.restoreSelection(context)
    this.editor.postMarkState()
    return true
  }

  adjustFontSize(direction: -1 | 1) {
    const state = this.getState()
    if(!state.canMark || state.widgetMarks?.includes("font-size") === false) return false
    const current = Number.parseFloat(this.getStyleState()["font-size"] ?? "") || (!state.widgetMarks && this.computedFontSize()) || 16
    const sizes = fontSizeOptions.flatMap(option => {
      const size = Number.parseFloat(option.value)
      return Number.isFinite(size)? [size]: []
    })
    const size = direction > 0
      ? sizes.find(candidate => candidate > current)
      : [...sizes].reverse().find(candidate => candidate < current)
    return size === undefined? false: this.setStyleMark("font-size", `${size}px`)
  }

  /** Clearing marks also accepts structural selections with no editable text. */
  get canRemoveMarks() {
    if(this.widgetMarkContext()) return false
    return !!this.editor.features.selection.selectedSectionElement
      || !!this.editor.features.selection.captureSelectedElement
      || this.editor.features.table.hasCellSelection
      || this.hasSpatialElementSelection
      || $.ranges.some(range => !range.collapsed && range.startContainer.getRootNode() === document
        && range.endContainer.getRootNode() === document && range.intersectsNode(document.body))
  }

  /** Removes every supported mark from the live selection, including structural scopes. */
  removeMarks() {
    if(this.widgetMarkContext()) return false
    const selection = document.getSelection()
    if(!selection) return false
    const section = this.editor.features.selection.selectedSectionElement
    const captured = this.editor.features.selection.captureSelectedElement
    const multiple = $.isMultiElementSelection ? $.selectedElements : []
    const selected = $.selectedElement
    const scopes = this.editor.features.table.hasCellSelection ? this.editor.features.table.selectedCells
      : section ? [section] : multiple.length ? multiple : captured && !this.isSVGTextSelection ? [captured] : []
    const original = Array.from({length: selection.rangeCount}, (_, index) => selection.getRangeAt(index).cloneRange())
    const backwards = selectionIsBackward(selection)
    const endUndoGroup = this.editor.doc?.beginUndoGroup()
    try {
      if(!scopes.length) return this.removeRangeMarks()
      let changed = false
      for(const element of scopes) {
        if(!document.body.contains(element)) continue
        const range = document.createRange()
        range.selectNode(element)
        $.selectRanges([range])
        changed = this.removeRangeMarks() || changed
      }
      return changed
    }
    finally {
      if(scopes.length) {
        if(multiple.length) $.selectElements(multiple)
        else if(original.length && original.every(range => range.startContainer.isConnected && range.endContainer.isConnected)) {
          $.selectRanges(original)
          if(backwards && original.length === 1) selection.setBaseAndExtent(original[0].endContainer, original[0].endOffset,
            original[0].startContainer, original[0].startOffset)
        }
      }
      endUndoGroup?.()
      if(section?.isConnected) this.editor.features.selection.selectSectionElement(section)
      else if(selected?.isConnected && !multiple.length && !this.editor.features.table.hasCellSelection) $.selectElement(selected, false)
      this.editor.postMarkState()
    }
  }

  private removeRangeMarks(): boolean {
    const selection = document.getSelection()
    if(!selection?.rangeCount) return false
    const range = selection.getRangeAt(0).cloneRange()
    const nodes: ChildNode[] = []
    const wrappers: Element[] = []
    const visit = (node: ChildNode) => {
      if(!range.intersectsNode(node) || !$.includesNode(node)
        || !this.isEditableHTMLContext(node.parentNode!, document.body)) return
      if(node instanceof Element) {
        if(isMarkElement(node) && node.localName !== "ruby" && this.isEditableHTMLContext(node, document.body)) {
          const contents = document.createRange()
          if(node.childNodes.length) contents.selectNodeContents(node)
          else contents.selectNode(node)
          if(range.compareBoundaryPoints(Range.START_TO_START, contents) <= 0
            && range.compareBoundaryPoints(Range.END_TO_END, contents) >= 0) wrappers.push(node)
        }
        if(!node.childNodes.length || Boolean(isAtomicEditingElement(node, this.editor.schema))
          || node.namespaceURI !== "http://www.w3.org/1999/xhtml"
          || node.getAttribute("contenteditable") === "false") {
          const bounds = document.createRange()
          bounds.selectNode(node)
          if(range.compareBoundaryPoints(Range.START_TO_START, bounds) <= 0
            && range.compareBoundaryPoints(Range.END_TO_END, bounds) >= 0) nodes.push(node)
        }
        else Array.from(node.childNodes).forEach(visit)
      }
    }
    if(!range.collapsed) Array.from(document.body.childNodes).forEach(visit)
    let changed = this.removeTextMarks()
    const context = this.getSelection()
    // Transparent marks such as links can wrap whole blocks; keep those blocks live.
    for(const wrapper of wrappers.reverse()) {
      if(!wrapper.isConnected) continue
      wrapper.replaceWith(...Array.from(wrapper.childNodes))
      changed = true
    }
    for(const node of nodes.reverse()) {
      if(!node.isConnected) continue
      const block = this.closestBlock(node.parentNode!) ?? document.body
      const nodeRange = document.createRange()
      nodeRange.selectNode(node)
      const matches = (element: Element) => isMarkElement(element)
        && this.isEditableHTMLContext(element, document.body)
      let ancestor = node.parentElement
      while(ancestor && ancestor !== block && !matches(ancestor)) ancestor = ancestor.parentElement
      if((!ancestor || ancestor === block) && (!(node instanceof Element) || !matches(node))) continue
      changed = this.removeMatching(matches, {
        selection, range: nodeRange, block, start: 0, end: 0, backwards: false, text: [],
      }, false) || changed
    }
    if(context) this.restoreSelection(context)
    else if(nodes.length && nodes.every(node => node.isConnected)) {
      const restored = document.createRange()
      restored.setStartBefore(nodes.at(-1)!)
      restored.setEndAfter(nodes[0])
      selection.removeAllRanges()
      selection.addRange(restored)
    }
    return changed
  }

  private removeTextMarks(): boolean {
    const svg = this.svgContext()
    if(svg) return this.clearSVG(svg)
    const svgRoots = this.selectedSVGTextRoots()
    const removedSVG = svgRoots.length ? this.clearSelectedSVGText(svgRoots) : false
    const graphics = svgRoots.map(root => root.closest("svg")!).filter((root, index, all) => all.indexOf(root) === index && !all.some(parent => parent !== root && parent.contains(root)))
    const formulas = [...this.editor.features.math.selectedFormulas, ...graphics]
      .sort((first, second) => first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
    const removedMath = this.editor.features.math.clearFormatting() || removedSVG
    if(this.editor.features.math.activeMath) return removedMath
    if(formulas.length) {
      const selection = document.getSelection()!
      const original = selection.getRangeAt(0).cloneRange()
      const backwards = $.isBackwards
      const rest = original.cloneRange()
      const ranges: Range[] = []
      for(const formula of formulas) {
        if(!formula.contains(rest.startContainer)) {
          const before = rest.cloneRange()
          before.setEndBefore(formula)
          if(!before.collapsed) ranges.push(before)
        }
        if(formula.contains(rest.endContainer)) {
          rest.collapse(false)
          break
        }
        rest.setStartAfter(formula)
      }
      if(!rest.collapsed) ranges.push(rest)
      let changed = removedMath
      try {
        for(const range of ranges.reverse()) {
          selection.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset)
          changed = this.removeTextMarks() || changed
        }
      }
      finally {
        selection.setBaseAndExtent(
          backwards ? original.endContainer : original.startContainer,
          backwards ? original.endOffset : original.startOffset,
          backwards ? original.startContainer : original.endContainer,
          backwards ? original.startOffset : original.endOffset,
        )
      }
      return changed
    }
    const removedRuby = this.removeRuby()
    const caret = this.getCaret()
    if(caret) {
      if(!this.effectiveCaretMarks(caret).size && !Object.keys(this.effectiveCaretStyles(caret)).length) return removedRuby || removedMath
      this.storeMarks(new Set(), caret.selection)
      this.storeStyles({}, caret.selection)
      this.editor.postMarkState()
      return true
    }
    const context = this.getSelection()
    if(!context || !context.text.some(({node}) => {
      for(let element = node.parentElement; element && element !== context.block; element = element.parentElement) {
        if(isMarkElement(element)) return true
      }
      return false
    })) return removedRuby || removedMath
    return this.removeMatching(isMarkElement, context) || removedRuby || removedMath
  }

  private effectiveCaretMarks(caret: MarkCaret) {
    this.clearStoredMarksIfSelectionChanged()
    return new Set(this.storedMarks ?? this.marksAt(caret.range.startContainer, caret.block))
  }

  private effectiveCaretStyles(caret: MarkCaret) {
    this.clearStoredMarksIfSelectionChanged()
    return {...(this.storedStyles ?? this.stylesAt(caret.range.startContainer, caret.block))}
  }

  private effectiveCaretAttributes(caret: MarkCaret) {
    this.clearStoredMarksIfSelectionChanged()
    return this.cloneAttributeValues(
      this.storedAttributes ?? this.attributesAt(caret.range.startContainer, caret.block),
    )
  }

  private setStoredMark(mark: MarkName, enabled: boolean, caret: MarkCaret) {
    if(enabled && !this.isMarkAllowed(mark)) return false
    const marks = this.effectiveCaretMarks(caret)
    if(marks.has(mark) === enabled) return false
    enabled? marks.add(mark): marks.delete(mark)
    this.storeMarks(marks, caret.selection)
    this.editor.postMarkState()
    return true
  }

  private setStoredStyle(property: StyleMarkName, value: string, caret: MarkCaret) {
    const styles = this.effectiveCaretStyles(caret)
    if((styles[property] ?? "") === value) return false
    if(value) styles[property] = value
    else delete styles[property]
    this.storeStyles(styles, caret.selection)
    this.editor.postMarkState()
    return true
  }

  private storeMarks(marks: Set<MarkName>, selection: Selection) {
    if(!selection.anchorNode || !selection.focusNode) return
    this.storedMarks = marks
    if(marks.has("bdo") && !this.storedAttributes?.bdo?.dir) {
      this.storedAttributes = {
        ...(this.storedAttributes ?? {}),
        bdo: {...(this.storedAttributes?.bdo ?? {}), dir: "ltr"},
      }
    }
    if(this.storedAttributes) {
      for(const mark of Object.keys(this.storedAttributes) as MarkName[]) {
        if(!marks.has(mark)) delete this.storedAttributes[mark]
      }
    }
    this.storeSelection(selection)
  }

  private storeStyles(styles: StyleMarkValues, selection: Selection) {
    if(!selection.anchorNode || !selection.focusNode) return
    const previousFont = this.storedStyles?.["font-family"]
    this.storedStyles = {...styles}
    this.storeSelection(selection)
    if(previousFont !== styles["font-family"]) this.syncFonts()
  }

  private storeAttributes(attributes: MarkAttributeValues, selection: Selection) {
    if(!selection.anchorNode || !selection.focusNode) return
    this.storedAttributes = this.cloneAttributeValues(attributes)
    this.storeSelection(selection)
  }

  private storeSelection(selection: Selection) {
    if(!selection.anchorNode || !selection.focusNode) return
    const range = this.editor.features.graphic.textEditingRange
    if(range) {
      this.storedSelection = {anchorNode: range.startContainer, anchorOffset: range.startOffset, focusNode: range.endContainer, focusOffset: range.endOffset}
      return
    }
    this.storedSelection = {
      anchorNode: selection.anchorNode,
      anchorOffset: selection.anchorOffset,
      focusNode: selection.focusNode,
      focusOffset: selection.focusOffset,
    }
  }

  private clearStoredMarks() {
    this.storedMarks = null
    this.storedStyles = null
    this.storedAttributes = null
    this.storedPopup = false
    this.storedSelection = null
  }

  private clearStoredMarksIfSelectionChanged() {
    if(!this.storedSelection) return
    const range = this.editor.features.graphic.textEditingRange
    if(range && range.startContainer === this.storedSelection.anchorNode && range.startOffset === this.storedSelection.anchorOffset
      && range.endContainer === this.storedSelection.focusNode && range.endOffset === this.storedSelection.focusOffset) return
    const selection = document.getSelection()
    if(selection?.anchorNode === this.storedSelection.anchorNode
      && selection.anchorOffset === this.storedSelection.anchorOffset
      && selection.focusNode === this.storedSelection.focusNode
      && selection.focusOffset === this.storedSelection.focusOffset) return
    this.clearStoredMarks()
  }

  /** Applies the explicit collapsed-caret mark set to the next typed text. */
  private handleBeforeInput(event: InputEvent) {
    const svg = this.svgContext()
    if(svg) return this.handleSVGInput(event, svg)
    if(this.editor.features.selection.isCaptureSelection) return
    if(!event.defaultPrevented && !event.isComposing && event.inputType === "insertParagraph") this.finishAutomaticLinkBeforeBreak()
    this.clearStoredMarksIfSelectionChanged()
    if(event.defaultPrevented || !["insertText", "insertReplacementText"].includes(event.inputType) || !event.data) return
    const attachmentPending = this.attachmentRequest?.draft && !!this.getAttachmentState()
    if(this.storedMarks === null && this.storedStyles === null && this.storedAttributes === null && !this.storedPopup && !attachmentPending) return

    const caret = this.getCaret()
    if(!caret) return
    const popupPending = this.storedPopup
    const desired = new Set(this.storedMarks ?? this.marksAt(caret.range.startContainer, caret.block))
    if(attachmentPending) desired.add("a")
    const desiredStyles = {...(this.storedStyles ?? this.stylesAt(caret.range.startContainer, caret.block))}
    const desiredAttributes = this.cloneAttributeValues(
      this.storedAttributes ?? this.attributesAt(caret.range.startContainer, caret.block),
    )
    event.preventDefault()

    const text = document.createTextNode(event.data)
    if(attachmentPending) {
      const link = document.createElement("a")
      link.setAttribute(attachmentDraftAttribute, "")
      link.append(text)
      caret.range.insertNode(link)
    }
    else caret.range.insertNode(text)
    caret.selection.setBaseAndExtent(text, 0, text, text.length)

    const unwanted = new Set(this.getState().marks.filter(mark => !desired.has(mark)))
    if(unwanted.size) {
      this.removeMatching(element => {
        const mark = this.semanticMarkName(element)
        return mark !== null && unwanted.has(mark)
      })
    }
    for(const mark of markNames) {
      if(desired.has(mark) && !this.getState().marks.includes(mark)) this.addMark(mark)
    }
    for(const property of styleMarkNames) {
      this.setStyleMark(property, desiredStyles[property] ?? "")
    }
    for(const [mark, attributes] of Object.entries(desiredAttributes) as [MarkName, Record<string, string>][]) {
      for(const [attribute, value] of Object.entries(attributes)) {
        if(value || attribute === "download") this.setMarkAttribute(mark, attribute, value)
      }
    }

    if(popupPending && this.insertPopup()) {
      const popup = this.selectedPopupToggle()
      if(popup) {
        const point = textPointAtOffset(popup, popup.textContent?.length ?? 0, [popup, popup.childNodes.length])
        $.move(point[0], point[1])
      }
    }
    else document.getSelection()?.collapseToEnd()
    this.clearStoredMarks()
    caret.block.dispatchEvent(new InputEvent("input", {
      bubbles: true,
      composed: true,
      data: event.data,
      inputType: event.inputType,
    }))
    this.editor.postMarkState()
  }

  private removeMatching(matches: (element: Element) => boolean, context?: MarkSelection | null, restore = true): boolean {
    if(context === undefined) {
      const spatial = this.spatialMarkRuns()
      if(spatial) return this.editSpatialMarks(spatial, run => this.unwrapSpatialMarks(run, matches))
      context = this.getSelection()
    }
    if(!context) return false
    if(context.split) return this.acrossTextRanges(context, () => this.removeMatching(matches))
    const originalElements = new Set(context.block.querySelectorAll("*"))
    const originalContainers = new Set<Element>()
    for(let element = context.range.startContainer instanceof Element ? context.range.startContainer : context.range.startContainer.parentElement;
      element && element !== context.block; element = element.parentElement) originalContainers.add(element)
    context.text.forEach(slice => {
      for(let element = slice.node.parentElement; element && element !== context.block; element = element.parentElement) {
        originalContainers.add(element)
      }
    })
    const boundary = document.createElement("span")
    boundary.append(context.range.extractContents())
    context.range.insertNode(boundary)

    // A partially selected ancestor has to be split around the selection.
    // Non-target inline ancestors are cloned into the selection so their
    // formatting is retained while the requested mark is lifted away.
    while(true) {
      let target = boundary.parentElement
      while(target && target !== context.block && !matches(target)) {
        target = target.parentElement
      }
      if(!target || target === context.block) break

      while(boundary.parentElement && boundary.parentElement !== target) {
        this.promoteBoundary(boundary, true)
      }
      if(boundary.parentElement === target) this.promoteBoundary(boundary, false)
    }

    const descendants = Array.from(boundary.querySelectorAll("*"))
      .filter(matches)
      .reverse()
    descendants.forEach(element => element.replaceWith(...Array.from(element.childNodes)))

    boundary.replaceWith(...Array.from(boundary.childNodes))
    originalContainers.forEach(element => {
      if(element.isConnected && isMarkElement(element) && !this.hasContent(element)) element.remove()
    })
    Array.from(context.block.querySelectorAll("*")).reverse().forEach(element => {
      if(!originalElements.has(element) && isMarkElement(element) && !this.hasContent(element)) element.remove()
    })
    if(restore) {
      context.block.normalize()
      this.restoreSelection(context)
    }
    this.editor.postMarkState()
    return true
  }

  /** Moves the temporary selection boundary one parent upwards. */
  private promoteBoundary(boundary: Element, preserveParent: boolean) {
    const parent = boundary.parentElement
    const grandparent = parent?.parentNode
    if(!parent || !grandparent) return

    const before = cloneWithoutEditorMarkers(parent, false) as Element
    while(parent.firstChild && parent.firstChild !== boundary) before.append(parent.firstChild)

    const after = cloneWithoutEditorMarkers(parent, false) as Element
    while(boundary.nextSibling) after.append(boundary.nextSibling)

    const keepBefore = this.hasContent(before)
    if(preserveParent) {
      const selectedParent = cloneWithoutEditorMarkers(parent, false) as Element
      if(keepBefore) selectedParent.removeAttribute("id")
      selectedParent.append(...Array.from(boundary.childNodes))
      boundary.append(selectedParent)
    }

    if(keepBefore) grandparent.insertBefore(before, parent)
    grandparent.insertBefore(boundary, parent)
    if(this.hasContent(after)) {
      if(keepBefore || preserveParent) after.removeAttribute("id")
      grandparent.insertBefore(after, parent)
    }
    parent.remove()
  }

  private applyStyleToBoundary(boundary: Element, property: StyleMarkName, value: string) {
    let wrapper: HTMLSpanElement | null = null
    for(const node of Array.from(boundary.childNodes)) {
      if(node instanceof HTMLElement && isStyleMarkSpan(node)) {
        node.style.setProperty(property, value)
        wrapper = null
        continue
      }
      if(!wrapper) {
        wrapper = document.createElement("span")
        wrapper.style.setProperty(property, value)
        boundary.insertBefore(wrapper, node)
      }
      wrapper.append(node)
    }
  }

  private removeEmptyStyleSpan(span: HTMLElement) {
    if(span.style.length) return
    span.removeAttribute("style")
    if(!Array.from(span.attributes).some(attribute =>
      attribute.name !== "class"
      || attribute.value.split(/\s+/).some(name => name && !name.startsWith("◆")),
    )) span.replaceWith(...Array.from(span.childNodes))
  }

  /** Merges adjacent span runs with the same style set after range splitting. */
  private mergeStyleSpans(root: Element) {
    for(const child of Array.from(root.children)) this.mergeStyleSpans(child)
    let node: ChildNode | null = root.firstChild
    while(node) {
      const next: ChildNode | null = node.nextSibling
      if(node instanceof HTMLElement
        && next instanceof HTMLElement
        && node.localName === "span"
        && this.elementsEquivalent(node, next)) {
        node.append(...Array.from(next.childNodes))
        next.remove()
        continue
      }
      node = next
    }
  }

  private hasContent(element: Element) {
    return Array.from(element.childNodes).some(node => !(node instanceof Text) || node.length > 0)
  }

  private mergeEquivalentSiblings(wrapper: Element) {
    if(!wrapper.isConnected) return
    let merged = wrapper
    const previous = merged.previousSibling
    if(previous instanceof Element && this.elementsEquivalent(previous, merged)) {
      previous.append(...Array.from(merged.childNodes))
      merged.remove()
      merged = previous
    }
    const next = merged.nextSibling
    if(next instanceof Element && this.elementsEquivalent(merged, next)) {
      merged.append(...Array.from(next.childNodes))
      next.remove()
    }
  }

  private elementsEquivalent(a: Element, b: Element) {
    if(a.localName !== b.localName) return false
    const aAttributes = this.normalizedAttributes(a)
    const bAttributes = this.normalizedAttributes(b)
    return aAttributes.length === bAttributes.length
      && aAttributes.every(([name, value], index) =>
        bAttributes[index]?.[0] === name && bAttributes[index]?.[1] === value,
      )
  }

  private normalizedAttributes(element: Element): [string, string][] {
    return Array.from(element.attributes).flatMap(attribute => {
      if(attribute.name === "class") {
        const classes = authoredClassValue(attribute.value, true)
        return classes ? [["class", classes] as [string, string]] : []
      }
      if(attribute.name === "style" && element instanceof HTMLElement) {
        const declarations: string[] = []
        for(let index = 0; index < element.style.length; index++) {
          const property = element.style.item(index)
          declarations.push(`${property}:${element.style.getPropertyValue(property).trim()}!${element.style.getPropertyPriority(property)}`)
        }
        return declarations.length? [["style", declarations.sort().join(";")] as [string, string]]: []
      }
      return [[attribute.name, attribute.value] as [string, string]]
    }).sort(([a], [b]) => a.localeCompare(b))
  }

  /** Style-only spans belong to the dedicated style controls, not the semantic Span group. */
  private semanticMarkName(element: Element) {
    if(popupElementRole(element)) return null
    const mark = canonicalMarkName(element.localName)
    return mark === "span" && isStyleMarkSpan(element) ? null : mark
  }

  private elementIsGroupMember(element: Element, members: readonly MarkName[]) {
    const mark = this.semanticMarkName(element)
    return mark !== null && members.includes(mark)
  }

  private getCaret(): MarkCaret | null {
    if(this.editor.features.table.hasCellSelection || this.widgetMarkContext() || this.hasSpatialElementSelection) return null
    const selection = document.getSelection()
    if(!selection?.rangeCount || !selection.anchorNode || !selection.focusNode || !selection.isCollapsed) return null
    if($.isGapSelection || $.isEmptyDocumentSelection) return null

    const range = selection.getRangeAt(0).cloneRange()
    const block = this.closestBlock(range.startContainer)
    if(!block || !document.body.contains(block) || !this.isEditableHTMLContext(range.startContainer, block)) return null

    // The slide background is an insertion point. Typing there creates the text box.
    if(range.startContainer instanceof Element && (this.editor.positioning.isSurface(range.startContainer)
      || !this.editor.schema.findValidContentTypes(range.startContainer).includes("#text"))) return null

    return {selection, range, block}
  }

  private isEditableHTMLContext(node: Node, block: Element) {
    if(atomicEditingContainer(node, this.editor.schema)) return false
    let element = node instanceof Element? node: node.parentElement
    while(element) {
      if(element.namespaceURI !== "http://www.w3.org/1999/xhtml"
        || element.getAttribute("contenteditable") === "false"
        || this.editor.schema.get(element)?.headOnly) return false
      if(element === block) return true
      element = element.parentElement
    }
    return false
  }

  private marksAt(node: Node, block: Element, includeBlock = true) {
    const marks = new Set<MarkName>()
    let element = node instanceof Element? node: node.parentElement
    while(element && element !== block.parentElement) {
      if(element === block && !includeBlock) break
      const mark = this.semanticMarkName(element)
      if(mark) marks.add(mark)
      if(element === block) break
      element = element.parentElement
    }
    return marks
  }

  private markElementAt(node: Node, block: Element, mark: MarkName) {
    let element = node instanceof Element? node: node.parentElement
    while(element && element !== block.parentElement) {
      if(this.semanticMarkName(element) === mark) return element
      if(element === block) break
      element = element.parentElement
    }
    return null
  }

  private rubyAt(node: Node | null) {
    let element = node instanceof Element ? node : node?.parentElement
    while(element && element !== document.body) {
      if(element.namespaceURI === "http://www.w3.org/1999/xhtml" && element.localName === "ruby") return element
      element = element.parentElement
    }
    return null
  }

  /** Resolves only one ruby element; selections spanning separate ruby runs are deliberately ambiguous. */
  private selectedRuby() {
    const spatial = this.spatialMarkRuns()
    if(spatial) {
      const ruby = this.rubyAt(spatial[0]?.text[0] ?? null)
      return ruby && spatial.every(run => run.text.every(node => this.rubyAt(node) === ruby)) ? ruby : null
    }
    const selection = document.getSelection()
    if(!selection?.rangeCount || !selection.anchorNode || !selection.focusNode) return null
    if(selection.anchorNode === selection.focusNode && selection.anchorNode instanceof Element
      && Math.abs(selection.anchorOffset - selection.focusOffset) === 1) {
      const index = Math.min(selection.anchorOffset, selection.focusOffset)
      const selected = selection.anchorNode.childNodes.item(index)
      if(selected instanceof HTMLElement && selected.localName === "ruby") return selected
    }
    const anchor = this.rubyAt(selection.anchorNode)
    const focus = this.rubyAt(selection.focusNode)
    return anchor && anchor === focus ? anchor : null
  }

  private selectionContainsRuby(context: MarkSelection) {
    if(context.text.some(({node}) => this.rubyAt(node) !== null)) return true
    const ruby = (element: Element) => element.namespaceURI === "http://www.w3.org/1999/xhtml" && element.localName === "ruby"
    // As in resolveSelection: the ancestors of the range's start, then the
    // elements from there to its end, instead of every element of the block.
    const {range, block} = context
    if(block.contains(range.startContainer)) {
      for(let ancestor = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
        ancestor && ancestor !== block; ancestor = ancestor.parentElement) if(ruby(ancestor) && range.intersectsNode(ancestor)) return true
    }
    for(const element of nodesInRange(range, block, NodeFilter.SHOW_ELEMENT)) if(ruby(element as Element)) return true
    return false
  }

  private selectionInside(element: Element) {
    const selection = document.getSelection()
    return !!selection?.anchorNode && element.contains(selection.anchorNode)
      || !!selection?.focusNode && element.contains(selection.focusNode)
  }

  private selectRubyBase(ruby: Element) {
    const base = Array.from(ruby.childNodes).filter(node =>
      !(node instanceof HTMLElement) || node.localName !== "rt" && node.localName !== "rp",
    )
    const selection = document.getSelection()
    if(!selection) return
    if(base.length) {
      this.selectNodes(base)
    }
    else {
      const range = document.createRange()
      range.selectNodeContents(ruby)
      range.collapse(true)
      selection.removeAllRanges()
      selection.addRange(range)
    }
  }

  private selectNodes(nodes: Node[]) {
    const textNodes: Text[] = []
    for(const node of nodes) {
      if(node instanceof Text) {
        textNodes.push(node)
        continue
      }
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
      while(walker.nextNode()) textNodes.push(walker.currentNode as Text)
    }
    const selection = document.getSelection()
    if(!selection) return
    if(textNodes.length) {
      const last = textNodes.at(-1)!
      selection.setBaseAndExtent(textNodes[0], 0, last, last.length)
      return
    }
    const range = document.createRange()
    range.setStartBefore(nodes[0])
    range.setEndAfter(nodes.at(-1)!)
    selection.removeAllRanges()
    selection.addRange(range)
  }

  private markElementsForSelection(context: MarkSelection, mark: MarkName) {
    const elements = new Set<Element>()
    for(const {node} of context.text) {
      const element = this.markElementAt(node, context.block, mark)
      if(element) elements.add(element)
    }
    return [...elements]
  }

  private attributesAt(node: Node, block: Element) {
    const attributes: MarkAttributeValues = {}
    for(const mark of markNames) {
      const options = markAttributeOptionsFor(mark)
      if(!options.length) continue
      const element = this.markElementAt(node, block, mark)
      if(!element) continue
      attributes[mark] = Object.fromEntries(
        options.filter(option => !["download", "data-reference", "data-reference-locator"].includes(option.name) || element.hasAttribute(option.name)).map(option => [option.name, element.getAttribute(option.name) ?? ""]),
      )
    }
    return attributes
  }

  private cloneAttributeValues(attributes: MarkAttributeValues) {
    return Object.fromEntries(
      Object.entries(attributes).map(([mark, values]) => [mark, {...values}]),
    ) as MarkAttributeValues
  }

  private referenceHref() {
    const used = new Set(Array.from(document.querySelectorAll("a[href], [id]")).flatMap(node => [node.getAttribute("href"), `#${node.id}`]))
    let href: string
    do { href = `#ref-${crypto.randomUUID()}` } while(used.has(href))
    return href
  }

  private applyMarkAttribute(element: Element, attribute: string, value: string | null) {
    if(!this.editingLink && element.localName === "a" && attribute === "href" && element.hasAttribute("data-reference") && value) {
      const previous = element.getAttribute("href")
      collectReferences(document.body).find(reference => reference.href === previous)?.anchors
        .forEach(anchor => anchor.setAttribute("href", value))
    }
    if(element.localName === "a" && attribute === "data-reference" && value) {
      if(!element.getAttribute("href")) element.setAttribute("href", this.referenceHref())
      const href = element.getAttribute("href")
      const existing = collectReferences(document.body).find(reference => reference.href === href)
      existing?.anchors.forEach(anchor => anchor.setAttribute(attribute, value))
    }
    if(value !== null && (value || attribute === "download")) element.setAttribute(attribute, value)
    else element.removeAttribute(attribute)
  }

  private stylesAt(node: Node, block: Element, includeBlock = true) {
    const styles: StyleMarkValues = {}
    let element = node instanceof Element? node: node.parentElement
    while(element && element !== block.parentElement) {
      if(element === block && !includeBlock) break
      if(isStyleMarkSpan(element)) {
        for(const property of styleMarkNames) {
          if(styles[property] !== undefined) continue
          const value = (element as HTMLElement).style.getPropertyValue(property).trim()
          if(value) styles[property] = value
        }
      }
      if(element === block) break
      element = element.parentElement
    }
    return styles
  }

  private computedFontSize() {
    const selection = document.getSelection()
    const node = selection?.rangeCount? selection.getRangeAt(0).startContainer: null
    const element = node instanceof Element? node: node?.parentElement
    if(!element) return 0
    return Number.parseFloat(getComputedStyle(element).fontSize) || 0
  }

  private normalizeStyleValue(property: StyleMarkName, value: string) {
    if(!value.trim()) return ""
    const span = document.createElement("span")
    span.style.setProperty(property, value)
    return span.style.getPropertyValue(property).trim()
  }

  get hasSpatialElementSelection() {
    return this.spatialMarkRoots().length > 0
  }

  get spatialSelectionKey() {
    const roots = this.spatialMarkRoots()
    return roots.length ? JSON.stringify(roots.map(root => pathFromNode(document.body, root))) : undefined
  }

  private spatialMarkRoots() {
    const {canvas, slides, selection, table} = this.editor.features
    if(!(canvas.active || slides.active) || table.hasCellSelection) return []
    const owner = selection.selectedSectionElement ?? selection.captureSelectedElement
    if(owner) return [owner]
    const selected = $.selectedElements
    return selected.length > 1 || $.isElementSelection ? selected : []
  }

  /** Group complete phrasing subtrees without crossing blocks or opaque DOM. */
  private spatialMarkRuns(): SpatialMarkRun[] | null {
    if(!this.selectionReads) return this.resolveSpatialMarkRuns()
    this.spatialSelectionRead ??= {value: this.resolveSpatialMarkRuns()}
    return this.spatialSelectionRead.value
  }

  private resolveSpatialMarkRuns(): SpatialMarkRun[] | null {
    const roots = this.spatialMarkRoots()
    if(!roots.length) return null
    const runs: SpatialMarkRun[] = []
    const inlineText = (node: ChildNode): Text[] | null => {
      if(node instanceof Text) return node.length ? [node] : []
      if(!(node instanceof Element)) return []
      const rubyAnnotation = node.matches("ruby > rt, ruby > rp")
      if(!rubyAnnotation && !this.editor.schema.isPhrasing(node) || node.localName.includes("-") || node.hasAttribute("is")
        || !this.isEditableHTMLContext(node, document.body)) return null
      const text: Text[] = []
      for(const child of node.childNodes) {
        const childText = inlineText(child)
        if(!childText) return null
        text.push(...childText)
      }
      return rubyAnnotation ? [] : text
    }
    const visit = (container: Element) => {
      if(slideLayoutRole(container) === "navigation" || !this.isEditableHTMLContext(container, document.body)) return
      let nodes: ChildNode[] = []
      let text: Text[] = []
      const flush = () => {
        if(text.some(node => node.data.trim())) runs.push({container, nodes, text})
        nodes = []
        text = []
      }
      for(const node of container.childNodes) {
        const childText = inlineText(node)
        if(childText) {
          nodes.push(node)
          text.push(...childText)
        }
        else if(node instanceof Element) {
          flush()
          visit(node)
        }
      }
      flush()
    }
    for(const root of roots) {
      if(!roots.some(other => other !== root && other.contains(root))) visit(root)
    }
    return runs
  }

  private editSpatialMarks(runs: SpatialMarkRun[], edit: (run: SpatialMarkRun) => boolean) {
    if(!runs.length) return false
    const selected = $.selectedElements
    const section = this.editor.features.selection.selectedSectionElement
    const endUndoGroup = this.editor.doc?.beginUndoGroup()
    let changed = false
    try {
      for(const run of runs) {
        if(run.container.isConnected && run.nodes.every(node => node.parentNode === run.container)) changed = edit(run) || changed
      }
    }
    finally {
      if(changed && !section && selected.length) {
        const current = $.selectedElements
        if(current.length !== selected.length || current.some((element, index) => element !== selected[index])) {
          $.selectElements(selected)
        }
      }
      endUndoGroup?.()
    }
    if(changed) this.editor.postMarkState()
    return changed
  }

  private spatialRunElements(run: SpatialMarkRun) {
    return run.nodes.flatMap(node => node instanceof Element ? [node, ...node.querySelectorAll("*")] : [])
  }

  private spatialMarkElements(runs: SpatialMarkRun[], mark: MarkName) {
    return [...new Set(runs.flatMap(run => this.spatialRunElements(run).filter(element => this.semanticMarkName(element) === mark)))]
  }

  private spatialMarkAllowed(run: SpatialMarkRun, mark: MarkName) {
    const allowed = this.allowedMarksAt(run.container)
    if(allowed && !allowed.includes(mark)) return false
    if(mark === "a" && run.container.closest("a, button")) return false
    if(mark === "ruby" && run.container.closest("ruby")) return false
    const excluded = mark === "a" ? "a, button, [tabindex]" : mark === "ruby" ? "ruby" : null
    return !excluded || !run.nodes.some(node => node instanceof Element && (node.matches(excluded) || node.querySelector(excluded)))
  }

  private wrapSpatialMark(run: SpatialMarkRun, mark: MarkName, annotation = "", fallback = false) {
    if(run.text.every(node => this.marksAt(node, run.container, false).has(mark))) return false
    if(!this.spatialMarkAllowed(run, mark)) return false
    const wrapper = document.createElement(mark)
    if(mark === "bdo") wrapper.setAttribute("dir", "ltr")
    run.container.insertBefore(wrapper, run.nodes[0])
    wrapper.append(...run.nodes)
    if(mark === "ruby") this.appendRubyAnnotation(wrapper, annotation, fallback)
    return true
  }

  private unwrapSpatialMarks(run: SpatialMarkRun, matches: (element: Element) => boolean) {
    const wrappers = this.spatialRunElements(run).filter(matches)
    for(const wrapper of wrappers.reverse()) {
      const children = Array.from(wrapper.childNodes).filter(node => wrapper.localName !== "ruby"
        || !(node instanceof Element && (node.localName === "rt" || node.localName === "rp")))
      wrapper.replaceWith(...children)
    }
    return wrappers.length > 0
  }

  private styleSpatialRun(run: SpatialMarkRun, property: StyleMarkName, value: string) {
    if(value && !this.spatialMarkAllowed(run, "span")) return false
    if(run.text.every(node => (this.stylesAt(node, run.container, false)[property] ?? "") === value)) return false
    const spans = this.spatialRunElements(run).filter((element): element is HTMLElement => isStyleMarkSpan(element))
    const wrapper = document.createElement("span")
    if(value) {
      wrapper.style.setProperty(property, value)
      run.container.insertBefore(wrapper, run.nodes[0])
      wrapper.append(...run.nodes)
    }
    for(const span of spans.reverse()) {
      span.style.removeProperty(property)
      this.removeEmptyStyleSpan(span)
    }
    return true
  }

  /** Format independent text runs without extracting structural or atomic elements. */
  private acrossTextRanges(context: MarkSelection, command: () => boolean): boolean {
    // Commands may normalize adjacent text nodes. Resolve each run from its
    // text offsets afresh instead of retaining nodes invalidated by an edit.
    const runs = context.text.map(slice => ({
      start: this.textOffset(context.block, slice.node, slice.start)!,
      end: this.textOffset(context.block, slice.node, slice.end)!,
    }))
    const endUndoGroup = this.editor.doc?.beginUndoGroup()
    let changed = false
    try {
      for(const run of runs.reverse()) {
        if(!context.block.isConnected) break
        const start = textPointAtOffset(context.block, run.start, undefined, "forward")
        const end = this.textPoint(context.block, run.end)
        context.selection.setBaseAndExtent(...start, ...end)
        changed = command() || changed
      }
    }
    finally {
      this.restoreSelection(context)
      endUndoGroup?.()
    }
    return changed
  }

  private selectionReads = 0
  private selectionRead: {value: MarkSelection | null} | null = null
  private spatialSelectionRead: {value: SpatialMarkRun[] | null} | null = null

  /** Lets the getters of one state report share a single reading of the
   * selection. Resolving a range walks its blocks and text, which is
   * proportional to the selection for each getter otherwise. The DOM and
   * selection must not change inside `read`. */
  readSelectionOnce<T>(read: () => T): T {
    this.selectionReads++
    try { return read() }
    finally {
      if(--this.selectionReads === 0) {
        this.selectionRead = null
        this.spatialSelectionRead = null
      }
    }
  }

  private getSelection(): MarkSelection | null {
    if(!this.selectionReads) return this.resolveSelection()
    this.selectionRead ??= {value: this.resolveSelection()}
    return this.selectionRead.value
  }

  private resolveSelection(): MarkSelection | null {
    if(this.widgetMarkContext() || this.hasSpatialElementSelection) return null
    const selection = document.getSelection()
    if(!selection?.rangeCount || !selection.anchorNode || !selection.focusNode || selection.isCollapsed) return null

    const range = selection.getRangeAt(0).cloneRange()
    const startBlock = this.closestBlock(range.startContainer)
    const endBlock = this.closestBlock(range.endContainer)
    const common = range.commonAncestorContainer
    if(!common) return null
    let block = startBlock && startBlock === endBlock ? startBlock
      : common instanceof Element ? common : common.parentElement
    while(block && isMarkElement(block)) block = block.parentElement
    if(!block || !document.body.contains(block)) return null

    const text = this.selectedText(range, block)
    if(!text.length) return null

    // Keep the existing inline operation for a contiguous phrasing range.
    // Structural selections and holes around atomic content use text runs.
    let split = startBlock !== endBlock || !startBlock && range.startContainer !== range.endContainer
    const inspect = (element: Element) => {
      if(!$.includesNode(element)
        || !this.isEditableHTMLContext(element, document.body)
        || !this.editor.schema.isPhrasing(element)
        || !element.textContent
          && !isParagraphContent(element)
          && !this.editor.schema.findValidContentTypes(element).includes("#text")) split = true
    }
    // The elements the range intersects are the ancestors of its start and
    // the elements from there to its end. Testing every element of the block
    // takes time proportional to the document when the block is BODY.
    for(let ancestor = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
      ancestor && ancestor !== block; ancestor = ancestor.parentElement) inspect(ancestor)
    for(const element of nodesInRange(range, block, NodeFilter.SHOW_ELEMENT)) inspect(element as Element)

    // A single text slice never extracts surrounding elements.
    if(range.startContainer === range.endContainer && range.startContainer instanceof Text) split = false

    const start = this.textOffset(block, range.startContainer, range.startOffset)
    const end = this.textOffset(block, range.endContainer, range.endOffset)
    if(start === null || end === null || start === end) return null

    return {
      selection,
      range,
      block,
      start: Math.min(start, end),
      end: Math.max(start, end),
      backwards: selectionIsBackward(selection),
      text,
      split,
    }
  }

  /** One selection or mark state asks for the same nodes' blocks many times,
   * and each answer resolves the schema's content rules. An answer holds until
   * a node moves or an attribute changes; typed text cannot change it. */
  private blockCache = new WeakMap<Node, Element | null>()
  private blockObserver: MutationObserver | null = null
  private readonly clearBlockCache = () => { this.blockCache = new WeakMap() }

  private closestBlock(node: Node) {
    // Commands ask again before their mutation records are delivered.
    if(this.blockObserver?.takeRecords().length) this.clearBlockCache()
    const known = this.blockObserver ? this.blockCache.get(node) : undefined
    if(known !== undefined) return known
    let current: Node | null = node
    while(current && current !== document.body) {
      if(!(current instanceof Element) && !(current instanceof Text)) return null
      if(this.editor.schema.isBlock(current) && !isSectionElement(current)) break
      current = current.parentElement
    }
    const block = current instanceof Element && this.editor.schema.isBlock(current) && !isSectionElement(current)? current: null
    if(this.blockObserver) this.blockCache.set(node, block)
    return block
  }

  private selectedText(range: Range, block: Element) {
    const slices: TextSlice[] = []
    // Walk the range, not the block: BODY is the block of a selected element.
    for(const node of nodesInRange(range, block, NodeFilter.SHOW_TEXT) as Generator<Text, void, undefined>) {
      if(block.namespaceURI !== SVG_NAMESPACE
        && (!$.includesNode(node) || !this.isEditableHTMLContext(node, document.body))) continue

      const startRelation = range.comparePoint(node, 0)
      const endRelation = range.comparePoint(node, node.length)
      if(startRelation > 0 || endRelation < 0) continue
      if(startRelation < 0 && range.startContainer !== node) continue
      if(endRelation > 0 && range.endContainer !== node) continue

      const start = range.startContainer === node? range.startOffset: 0
      const end = range.endContainer === node? range.endOffset: node.length
      if(start < end) slices.push({node, start, end})
    }
    return slices
  }

  private textOffset(block: Element, node: Node, offset: number) {
    return textOffsetIn(block, node, offset)
  }

  private textPoint(block: Element, offset: number): [Node, number] {
    return textPointAtOffset(block, offset)
  }

  private restoreSelection(context: MarkSelection) {
    const start = textPointAtOffset(context.block, context.start, undefined, "forward")
    const end = this.textPoint(context.block, context.end)
    const [anchor, focus] = context.backwards? [end, start]: [start, end]
    context.selection.setBaseAndExtent(anchor[0], anchor[1], focus[0], focus[1])
  }

  private handleShortcut(event: KeyboardEvent) {
    if(event.defaultPrevented || event.isComposing) return
    const widget = this.widgetMarkContext()
    if(!widget && this.editor.features.selection.isCaptureSelection && !this.isSVGTextSelection && !this.hasSpatialElementSelection) return
    if(widget && this.resolveWidgetShortcut) {
      const action = this.resolveWidgetShortcut(event)
      if(action !== "mark:b" && action !== "mark:i" && action !== "mark:u") return
      const name = action.at(-1) as "b" | "i" | "u"
      if(!widget.names.includes(name)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      this.sendWidgetMark(widget, name)
      return
    }
    // Option can transform event.key into a symbol on macOS. Prefer the
    // physical letter code so the displayed Option+Shift shortcut still
    // works, then fall back for synthetic and older keyboard events.
    const key = /^Key[A-Z]$/.test(event.code)
      ? event.code.slice(3).toLowerCase()
      : event.key.toLowerCase()
    const option = primaryMarkOptions.find(candidate => candidate.shortcutKey === key)
    const standard = Boolean(option && hasStandardMarkShortcut(option)
      && modifierKeyDown(event) && !event.altKey && !event.shiftKey)
    const legacy = Boolean(option && event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey)
    if(widget && (!option || !["b", "i", "u"].includes(option.name) || !widget.names.includes(option.name))) return
    if(!option || excludedMarkNames.includes(option.name) || !standard && !legacy || !this.getState().canMark) return

    event.preventDefault()
    event.stopImmediatePropagation()
    if(this.readerMarks && !this.readerMarks().has(option.name === "a" ? "link" : option.name)) return
    if(option.name === "a" && this.requestLinkEditing) return this.requestLinkEditing()
    const group = mergedMarkGroupFor(option.name)
    if(group?.primary === option.name) this.toggleMarkGroup(option.name)
    else this.toggleMark(option.name)
  }

  private assertMark(mark: string): asserts mark is MarkName {
    if(canonicalMarkName(mark) !== mark) throw new TypeError(`Unsupported mark '${mark}'`)
  }

  private assertStyleMark(property: string): asserts property is StyleMarkName {
    if(!isStyleMarkName(property)) throw new TypeError(`Unsupported style mark '${property}'`)
  }

  private queueStateRefresh = () => {
    if(this.stateRefreshQueued) return
    this.stateRefreshQueued = true
    queueMicrotask(() => {
      this.stateRefreshQueued = false
      if(this.isEnabled) {
        this.syncFonts()
        if(!this.composing && this.automaticLinkBlock) {
          const block = this.automaticLinkBlock
          this.automaticLinkBlock = null
          this.applyAutomaticLinks(block)
        }
        // The selection path stays the final bridge update for a DOM mutation.
        this.editor.queueSelectionState({mark: true, path: true})
      }
    })
  }

}
