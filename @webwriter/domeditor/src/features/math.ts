import {localizeControl, t} from "../site-language"
import {batchPresentationStates, clearPresentationState, hasPresentationState, setPresentationState} from "../presentation-state.js"
import {EditorFeature, type DocumentListenerMap} from "."
import {$, fixedClientX, createAnchorPositioner, cloneWithoutEditorMarkers, clearEditorMarkerClasses, authoredClassValue, isAppendixInteraction, isFormControlInteraction, isOnApple, isWidgetShadowInteraction, removeEditorMarker} from "../utility"
import {MATH_NAMESPACE, emptyMath, mathArity, mathBoundaryPoint, mathCommandAliases, mathElement, mathOutsidePoint, mathRoot, mathRowNames, mathStructureOptions, mathTokenNames, mathTokenType, parseMathFragment, type MathSelectionState} from "../math"

import {hasTextStyleMark, styleMarkNames, textStyleMarks, textStyleMarkRules, textStyleMarkValue, type MarkName, type TextStyleMark} from "../marks"
import {parseInlineStyle} from "../inline-style-declarations"
import {MathCompletionInput} from "./math-completion"
import type {TransformationFeature} from "./transformation"
import {mathKeyboardTabEvent} from "../editor-bridge"
import formulaIcon from "@tabler/icons/outline/math.svg?raw"

const formulaStyleNames: readonly string[] = [...styleMarkNames, ...new Set(textStyleMarks.map(mark => textStyleMarkRules[mark].property))]

type Point = [Node, number]
type FormulaBox = NonNullable<ReturnType<TransformationFeature["orientedBox"]>>
type FormulaGeometry = {box: FormulaBox, matrices: WeakMap<Element, DOMMatrix>}
const formulaPlacementProperty = /^(?:position|top|right|bottom|left|inset(?:-.+)?|(?:min-|max-)?(?:width|height|inline-size|block-size)|margin(?:-.+)?|box-sizing|aspect-ratio|z-index|translate|rotate|scale|transform(?:-origin|-box)?)$/
const indexOf = (node: Node) => Array.from(node.parentNode!.childNodes).indexOf(node as ChildNode)
const isMath = (node: Node): node is Element => node instanceof Element && node.namespaceURI === MATH_NAMESPACE
const isRow = (node: Node): node is Element => isMath(node) && mathRowNames.has(node.localName)
const isToken = (node: Node): node is Element => isMath(node) && mathTokenNames.has(node.localName)
const plainToken = (node: Node): node is Element => isToken(node) && Array.from(node.childNodes).every(child => child.nodeType === Node.TEXT_NODE)
const before = (node: Node): Point => [node.parentNode!, indexOf(node)]
const after = (node: Node): Point => [node.parentNode!, indexOf(node) + 1]
const fencePairs: Record<string, string> = {")": "(", "]": "[", "}": "{", "⟩": "⟨", "⌋": "⌊", "⌉": "⌈"}
const closingFences = Object.fromEntries(Object.entries(fencePairs).map(([close, open]) => [open, close]))
const directions: Record<string, string> = {ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down", Home: "start", End: "end"}
const editingKeys = ["Backspace", "Delete", "Tab", "Enter", "Escape"]
const deadPowerText = (text: string) => text.normalize("NFD").replace(/\u0302/g, "").replace(/^[\^\u02c6]/, "")
const fenceText = (node: Node | null) => node && plainToken(node) && node.localName === "mo" && node.textContent?.length === 1 ? node.textContent : ""
const fencedRow = (node: Node): boolean => isMath(node) && node.localName === "mrow"
  && Boolean(fenceText(node.firstChild)) && fencePairs[fenceText(node.lastChild)] === fenceText(node.firstChild)
/** The closing token's end and its completed group's end are one boundary. */
const fenceEnd = ([node, offset]: Point) => {
  if(node instanceof Text && offset === node.length && !node.nextSibling && node.parentElement && plainToken(node.parentElement)) {
    node = node.parentElement
    offset = node.childNodes.length
  }
  if(plainToken(node) && offset === node.childNodes.length && node.parentNode) [node, offset] = after(node)
  return isMath(node) && fencedRow(node) && offset === node.childNodes.length ? node : null
}
const fencePoint = (point: Point): Point => {
  const group = fenceEnd(point)
  return group?.parentElement && isRow(group.parentElement) ? after(group) : point
}

/** Edits the authored MathML tree in place. The Selection is the formula caret;
 * only transient command text and presentation are kept outside the DOM. */
export class MathFeature extends EditorFeature {
  private overlay: HTMLDivElement | null = null
  private caret: HTMLSpanElement | null = null
  private placeholders = new Map<Element, HTMLDivElement>()
  private anchors = createAnchorPositioner()
  private placeholderFrame: number | null = null
  private placeholderResizeObserver: ResizeObserver | null = null
  private observer: MutationObserver | null = null
  private resizeObserver: ResizeObserver | null = null
  private observedRoot: Element | null = null
  private readonly handleResize = () => this.scheduleRefresh()
  private readonly handleBlur = () => {
    this.drag = null
    this.input?.suppress()
  }
  private marked = new Set<Element>()
  private frame: number | null = null
  private commandText: string | null = null
  private commandRange: Range | null = null
  private deadPowerPoint: Point | null = null
  private deadPowerInput: HTMLTextAreaElement | null = null
  private deadPowerTarget: Point | null = null
  private drag: {root: Element, pointerId: number} | null = null
  private hovered: Element | null = null
  private typingStyles: Record<string, string> | null = null
  private typingPoint: Point | null = null
  private input: MathCompletionInput | null = null
  private spelling = false

  private get zoom() { return this.editor.features.canvas.active ? this.editor.features.canvas.zoom : this.editor.features.slides.zoom }

  private pendingStyles() {
    const selection = document.getSelection()
    if(!selection?.isCollapsed || !this.typingPoint?.[0].isConnected
      || selection.anchorNode !== this.typingPoint[0] || selection.anchorOffset !== this.typingPoint[1]) {
      this.typingStyles = null
      this.typingPoint = null
    }
    return this.typingStyles
  }

  private formatTargets() {
    const root = this.activeMath
    const selection = document.getSelection()
    if(!root || this.inWidget(root) || !selection?.rangeCount) return []
    const range = selection.getRangeAt(0)
    if(this.selectedMath) return [root]
    if(range.collapsed || range.startContainer === range.endContainer && range.startContainer instanceof Text) {
      const element = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement
      return element && isMath(element) ? [element] : []
    }
    return [root, ...Array.from(root.querySelectorAll("*"))].filter(element => {
      if(!isMath(element) || this.inWidget(element) || !range.intersectsNode(element)) return false
      if(isToken(element)) {
        const contents = document.createRange()
        contents.selectNodeContents(element)
        // Browser selections can end inside the adjacent token at offset zero,
        // or start at its final text offset, without selecting any characters.
        if(plainToken(element) && element.firstChild instanceof Text && element.lastChild instanceof Text) {
          contents.setStart(element.firstChild, 0)
          contents.setEnd(element.lastChild, element.lastChild.length)
        }
        return range.compareBoundaryPoints(Range.END_TO_START, contents) < 0
          && range.compareBoundaryPoints(Range.START_TO_END, contents) > 0
      }
      const contents = document.createRange()
      contents.selectNode(element)
      return range.compareBoundaryPoints(Range.START_TO_START, contents) <= 0
        && range.compareBoundaryPoints(Range.END_TO_END, contents) >= 0
    }).filter((element, _, all) => !all.some(parent => parent !== element && parent.contains(element)))
  }

  private formattingValues(target: Element) {
    const values: Record<string, string> = {}
    for(let element: Element | null = target; element && isMath(element); element = element.parentElement) {
      const style = parseInlineStyle(element)
      for(const property of formulaStyleNames) {
        if(property in values) continue
        const value = style.getPropertyValue(property)
        if(value) values[property] = value
      }
    }
    return values
  }

  getFormatting() {
    const pending = this.pendingStyles()
    const targets = this.formatTargets()
    const samples = document.getSelection()?.isCollapsed ? targets : targets.flatMap(target => {
      const tokens = Array.from(target.querySelectorAll("*")).filter(element => isToken(element) && !this.inWidget(element))
      return tokens.length ? tokens : [target]
    })
    const values = samples.map(target => ({...this.formattingValues(target), ...pending}))
    const styles = Object.fromEntries(formulaStyleNames.flatMap(property =>
      values.length && values[0][property] && values.every(value => value[property] === values[0][property])
        ? [[property, values[0][property]]] : []))
    const math = this.activeMath
    if(math) {
      const family = parseInlineStyle(math).getPropertyValue("font-family")
      if(family) styles["font-family"] = family
      else delete styles["font-family"]
    }
    const marks = textStyleMarks.filter(mark => values.length > 0 && values.every(styles =>
      hasTextStyleMark(styles[textStyleMarkRules[mark].property] ?? "", mark)))
    return {canMark: targets.length > 0, marks, styles}
  }

  setFormatting(property: string, value: string) {
    if(!formulaStyleNames.includes(property)) return false
    const math = this.activeMath
    if(property === "font-family" && math) {
      if(parseInlineStyle(math).getPropertyValue(property) === value) return false
      this.writeFormatting(math, {[property]: value})
      this.editor.postMarkState()
      return true
    }
    const targets = this.formatTargets()
    if(!targets.length) return false
    const selection = document.getSelection()!
    if(selection.isCollapsed) {
      this.typingStyles = {...this.pendingStyles(), [property]: value}
      this.typingPoint = [selection.anchorNode!, selection.anchorOffset]
    }
    else for(const element of targets) {
      this.writeFormatting(element, {[property]: value})
      // A selected structure can contain explicit styles which override its own.
      for(const descendant of Array.from(element.querySelectorAll("*"))) {
        if(isMath(descendant) && !this.inWidget(descendant) && parseInlineStyle(descendant).getPropertyValue(property)) {
          this.writeFormatting(descendant, {[property]: value})
        }
      }
    }
    this.editor.postMarkState()
    return true
  }

  private writeFormatting(element: Element, values: Record<string, string>) {
    const style = parseInlineStyle(element)
    for(const [property, value] of Object.entries(values)) {
      if(value) style.setProperty(property, value)
      else style.removeProperty(property)
    }
    if(style.cssText) element.setAttribute("style", style.cssText)
    else element.removeAttribute("style")
  }

  formatMark(mark: MarkName, enabled?: boolean) {
    const styleMark = mark as TextStyleMark
    if(!textStyleMarks.includes(styleMark)) return false
    const targets = this.formatTargets()
    if(!targets.length) return false
    const {property} = textStyleMarkRules[styleMark]
    const next = enabled ?? !this.getFormatting().marks.includes(styleMark)
    if(document.getSelection()?.isCollapsed) {
      const values = {...this.formattingValues(targets[0]), ...this.pendingStyles()}
      return this.setFormatting(property, textStyleMarkValue(values[property] ?? "", styleMark, next))
    }
    for(const target of targets) {
      // Snapshot declarations before changing an ancestor. Explicit
      // descendants keep their individual values for the other marks.
      const values = [{element: target, current: this.formattingValues(target)[property] ?? ""}]
      for(const element of target.querySelectorAll("*")) {
        if(!isMath(element) || this.inWidget(element)) continue
        const current = parseInlineStyle(element).getPropertyValue(property)
        if(current) values.push({element, current})
      }
      for(const {element, current} of values) {
        const value = textStyleMarkValue(current, styleMark, next)
        if(value !== current) this.writeFormatting(element, {[property]: value})
      }
    }
    this.editor.postMarkState()
    return true
  }

  get selectedFormulas() {
    const selection = document.getSelection()
    if(!selection?.rangeCount || selection.isCollapsed) return []
    const range = selection.getRangeAt(0)
    return Array.from(document.body.querySelectorAll("math")).filter(element =>
      isMath(element) && range.intersectsNode(element) && !this.inWidget(element))
  }

  private inWidget(element: Element) {
    for(let ancestor: Element | null = element; ancestor; ancestor = ancestor.parentElement) {
      if(ancestor.localName.includes("-") || ancestor.hasAttribute("is")) return !this.editor.positioning.isSurface(ancestor)
    }
    return false
  }

  clearFormatting() {
    const selection = document.getSelection()
    if(!selection?.rangeCount) return false
    if(this.activeMath && selection.isCollapsed) {
      for(const property of formulaStyleNames) this.setFormatting(property, "")
      return true
    }
    const range = selection.getRangeAt(0)
    let changed = false
    const elements = this.activeMath
      ? this.formatTargets().flatMap(target => [target, ...target.querySelectorAll("*")])
      : Array.from(document.body.querySelectorAll("math, math *"))
    for(const element of elements) {
      if(!isMath(element) || this.inWidget(element) || !element.hasAttribute("style") || !range.intersectsNode(element)) continue
      const style = parseInlineStyle(element)
      if(!formulaStyleNames.some(property => style.getPropertyValue(property))) continue
      this.writeFormatting(element, Object.fromEntries(formulaStyleNames.map(property => [property, ""])))
      changed = true
    }
    if(changed) this.editor.postMarkState()
    return changed
  }

  actions = {
    insertMath: ({structure}: {type: "insertMath", structure?: string}) => this.insert(structure),
    editMath: ({command}: {type: "editMath", command: string}) => this.execute(command),
  } as const

  enable() {
    if(this.isEnabled) return
    super.enable()
    this.input = new MathCompletionInput({
      root: () => this.activeMath,
      command: () => this.commandText !== null && this.commandRange ? {text: this.commandText, range: this.commandRange} : null,
      addAppendix: element => this.editor.addAppendix(element),
      apply: (range, command) => {
        const root = this.activeMath
        if(!root || !this.editRange() || !range.startContainer.isConnected || !range.endContainer.isConnected
          || !root.contains(range.startContainer) || !root.contains(range.endContainer)) return false
        this.dismissCommand()
        if(command.startsWith("structure:")) {
          const result = this.insertStructure(range, command.slice(10), true, true)
          if(result) this.changed()
          return result
        }
        document.getSelection()?.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset)
        return this.execute(command)
      },
    })
    this.observer = new MutationObserver(() => this.scheduleRefresh())
    this.observer.observe(document.body, {subtree: true, childList: true, characterData: true, attributes: true})
    this.resizeObserver = new ResizeObserver(this.handleResize)
    this.placeholderResizeObserver = new ResizeObserver(this.handleResize)
    this.refreshPlaceholders()
    window.addEventListener("resize", this.handleResize)
    window.addEventListener("blur", this.handleBlur)
  }

  disable() {
    const captured = this.editor.features.selection.captureSelectedElement
    super.disable()
    if(captured?.localName === "math" || Array.from(this.marked).some(element => hasPresentationState(element, "element-capture-selected"))) {
      this.editor.features.selection.processSelection(undefined, {scrollIntoView: false})
    }
    this.observer?.disconnect()
    this.observer = null
    this.resizeObserver?.disconnect()
    this.placeholderResizeObserver?.disconnect()
    this.placeholderResizeObserver = null
    this.placeholders.forEach((placeholder, root) => {
      placeholder.remove()
      this.anchors.release(placeholder)
      clearPresentationState(root, "math-empty")
    })
    this.placeholders.clear()
    if(this.placeholderFrame !== null) cancelAnimationFrame(this.placeholderFrame)
    this.placeholderFrame = null
    this.anchors.destroy()
    this.anchors = createAnchorPositioner()
    this.resizeObserver = null
    this.observedRoot = null
    window.removeEventListener("resize", this.handleResize)
    window.removeEventListener("blur", this.handleBlur)
    if(this.frame !== null) cancelAnimationFrame(this.frame)
    this.frame = null
    this.clearPresentation()
    this.dismissCommand()
    this.cancelDeadPowerComposition()
    this.drag = null
    this.typingStyles = null
    this.typingPoint = null
    this.setHovered(null)
    this.input?.destroy()
    this.input = null
  }

  private accepts(event: Event) {
    return !event.defaultPrevented && !isAppendixInteraction(event) && !isFormControlInteraction(event)
      && !(this.selectedMath?.getAttribute("display") === "block" && !this.editor.features.selection.isCaptureSelection)
      && !isWidgetShadowInteraction(event, this.editor.schema)
      && (!this.editor.features.selection.isCaptureSelection || this.editor.features.selection.captureSelectedElement === this.activeMath)
  }

  // Capture before generic document commands can split or unwrap MathML.
  captureListeners: DocumentListenerMap = {
    pointerdown: event => {
      if(this.deadPowerInput && !event.composedPath().includes(this.deadPowerInput)) {
        this.cancelDeadPowerComposition()
        this.clearPresentation()
      }
      this.deadPowerPoint = null
    },
    contextmenu: () => { this.drag = null },
    pointerup: event => {
      if(!this.drag || this.drag.pointerId !== event.pointerId) return
      this.drag = null
      this.changed()
    },
    pointercancel: event => {
      if(this.drag?.pointerId === event.pointerId) this.drag = null
      this.setHovered(null)
    },
    pointermove: event => {
      if(this.drag?.pointerId === event.pointerId && !(event.buttons & 1)) this.drag = null
    },
    click: event => {
      if(event.button !== 0 || event.detail !== 2 || event.ctrlKey || event.metaKey
        || isAppendixInteraction(event) || isWidgetShadowInteraction(event, this.editor.schema)
        || !(event.target instanceof Node)) return
      const root = mathRoot(event.target)
      if(!root || mathBoundaryPoint(root, event.clientX, event.clientY, this.formulaGeometry(root)?.box)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      this.drag = null
      this.dismissCommand()
      $.selectElement(root)
      this.changed()
    },
    keydown: event => { if(this.accepts(event)) this.keydown(event) },
    compositionstart: event => {
      if(!this.accepts(event) || !this.atDeadPowerPoint()) return
      event.stopImmediatePropagation()
      this.captureDeadPowerComposition()
    },
    beforeinput: event => {
      if(!this.accepts(event)) return
      const boundary = $.mathBoundary
      if(boundary && boundary.element.getAttribute("display") !== "block"
        && ["insertText", "insertReplacementText"].includes(event.inputType) && event.data) {
        // Chromium canonicalizes a native insertion at MATH's outer edge to
        // its first/last token. Insert at the live Range to keep prose outside.
        event.preventDefault()
        event.stopImmediatePropagation()
        const text = document.createTextNode(event.data)
        $.range.insertNode(text)
        $.move(text, text.length)
        this.changed()
        return
      }
      if(!this.activeMath) return
      const deadPower = this.atDeadPowerPoint()
      const wordDeletion = event.inputType.startsWith("deleteWord")
      const wordTarget = wordDeletion ? event.getTargetRanges?.()[0] : undefined
      if(wordDeletion && (wordTarget || event.isTrusted)) {
        // Use the browser's word boundary, but keep its HTML editing engine
        // from replacing an emptied MathML token with an HTML <br>.
        event.preventDefault()
        event.stopImmediatePropagation()
        const math = this.activeMath
        if(!wordTarget || !math?.contains(wordTarget.startContainer) || !math.contains(wordTarget.endContainer)) return
        const range = document.createRange()
        range.setStart(wordTarget.startContainer, wordTarget.startOffset)
        range.setEnd(wordTarget.endContainer, wordTarget.endOffset)
        if(range.collapsed) return
        const token = range.startContainer.parentElement
        if(range.startContainer instanceof Text && range.startContainer === range.endContainer
          && range.startOffset === 0 && range.endOffset === range.startContainer.length
          && token && token.childNodes.length === 1 && plainToken(token) && token.parentElement && isRow(token.parentElement)) {
          range.selectNode(token)
        }
        const editRange = this.editRange(range)
        if(editRange && this.delete(editRange, event.inputType === "deleteWordBackward")) this.changed()
        return
      }
      // Keep the generic document listeners from claiming native line
      // deletion and alternate Cut bindings.
      if(/^delete(?:Word|SoftLine|HardLine|EntireSoftLine)/.test(event.inputType) || event.inputType === "deleteByCut") {
        event.stopImmediatePropagation()
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      if(deadPower && ["insertText", "insertCompositionText"].includes(event.inputType)) {
        const text = deadPowerText(event.data ?? "")
        if(text) {
          this.deadPowerPoint = null
          this.typeInput(text)
        }
        return
      }
      if(event.inputType === "historyUndo" || event.inputType === "historyRedo") {
        event.inputType === "historyUndo" ? this.editor.doc.undo() : this.editor.doc.redo()
        this.changed()
      }
      else if(event.inputType === "insertText") this.typeInput(event.data ?? "")
      else if(event.inputType === "insertReplacementText") this.execute(`text:${event.data ?? ""}`)
      else if(event.inputType.startsWith("delete")) this.execute(`delete:${event.inputType.includes("Forward") ? "forward" : "backward"}`)
      else if(event.inputType === "insertParagraph" || event.inputType === "insertLineBreak") this.execute("exit")
    },
    paste: event => {
      if(!this.accepts(event) || !this.activeMath) return
      event.preventDefault()
      event.stopImmediatePropagation()
      const html = event.clipboardData?.getData("text/html")
      if(html) {
        const fragment = this.editor.parseHTMLFragment(html).fragment
        const math = fragment.firstElementChild
        if(math?.namespaceURI === MATH_NAMESPACE && math.localName === "math" && fragment.children.length === 1) {
          const range = this.editRange()
          if(range && this.insertNodes(range, Array.from(math.childNodes))) this.changed()
          return
        }
      }
      this.execute(`text:${event.clipboardData?.getData("text/plain") ?? ""}`)
    },
    copy: event => this.clipboard(event, false),
    cut: event => this.clipboard(event, true),
    scroll: event => {
      const root = this.activeMath
      if(root && event.target instanceof Node && event.target.contains(root)
        || hasPresentationState(document.body, "math-boundary-caret")) this.scheduleRefresh()
    },
  }

  activeListeners: DocumentListenerMap = {
    pointerover: event => this.hover(event),
    pointerout: () => this.setHovered(null),
    pointerdown: event => this.pointerdown(event),
    pointermove: event => {
      this.hover(event)
      if(!this.drag || event.pointerId !== this.drag.pointerId) return
      if(!this.drag.root.isConnected || !document.getSelection()?.anchorNode?.isConnected) { this.drag = null; return }
      event.preventDefault()
      const root = this.drag.root
      const geometry = this.formulaGeometry(root)
      const rect = this.formulaRect(root, geometry)
      const point = geometry?.box.toLocal.transformPoint({x: event.clientX, y: event.clientY}) ?? {x: event.clientX, y: event.clientY}
      const boundary = mathBoundaryPoint(root, event.clientX, event.clientY, geometry?.box)
      const overFormula = point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom
      if(root.getAttribute("display") !== "block" && (!overFormula || boundary)) {
        const target = (geometry && overFormula ? boundary : null)
          ?? $.pointFromCoords(event.clientX, event.clientY, event.target, this.editor.schema, $.flowRoot)
        if(target) document.getSelection()?.extend(target.node, target.offset)
      }
      else document.getSelection()?.extend(...this.nearestPoint(root, point.x, point.y, geometry))
      this.refresh()
    },
    selectionchange: () => { this.pendingStyles(); this.scheduleRefresh() },
  }

  get activeMath() {
    if(!this.isEnabled) return null
    if(this.isComposingPower && this.deadPowerTarget?.[0].isConnected) return mathRoot(this.deadPowerTarget[0])
    const selection = document.getSelection()
    const selected = this.selectedMath
    if(selected?.localName === "math") return mathRoot(selected)
    const root = mathRoot(selection?.anchorNode ?? null)
    return root && mathRoot(selection?.focusNode ?? null) === root ? root : null
  }

  get isComposingPower() {
    return Boolean(this.deadPowerInput?.isConnected && this.editor.appendix.activeElement === this.deadPowerInput)
  }

  getState(): MathSelectionState | undefined {
    const math = this.activeMath
    return math ? {active: true, display: math.getAttribute("display") === "block" ? "block" : "inline"} : undefined
  }

  get selectedMath() {
    const selection = document.getSelection()
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null
    if(!range || range.startContainer !== range.endContainer || range.endOffset !== range.startOffset + 1) return null
    const node = range.startContainer.childNodes.item(range.startOffset)
    return node instanceof Element && node === mathRoot(node) ? node : null
  }

  /** Resolve placement from live HTML ancestors; widget contents remain atomic. */
  private textBlockAt(node: Node | null): Element | null {
    let element = node instanceof Element ? node : node?.parentElement
    let block: Element | null = null
    while(element && element !== document.body) {
      if(element.localName.includes("-") || element.hasAttribute("is")) return this.editor.positioning.isSurface(element) ? block : null
      if(!block && element.namespaceURI === document.body.namespaceURI
        && this.editor.features.manipulation.isTextBlock(element)) block = element
      element = element.parentElement
    }
    return block
  }

  adaptToPlacement(math: Element, container: Node) {
    math.setAttribute("display", this.textBlockAt(container) ? "inline" : "block")
  }

  private isSpatialItem(element: Element) {
    const {canvas, slides} = this.editor.features
    return canvas.active && element.parentElement === document.body || slides.isSurface(element.parentElement)
  }

  /** The top-level layout item owns its placement and rotation in either mode. */
  private transferSpatialPlacement(from: Element, to: Element) {
    const source = parseInlineStyle(from), target = parseInlineStyle(to)
    const properties = Array.from(source).filter(property => formulaPlacementProperty.test(property) && !target.getPropertyValue(property))
    if(!properties.length) return
    for(const property of properties) {
      target.setProperty(property, source.getPropertyValue(property), source.getPropertyPriority(property))
      source.removeProperty(property)
    }
    if(source.length) from.setAttribute("style", source.cssText)
    else from.removeAttribute("style")
    if(target.length) to.setAttribute("style", target.cssText)
  }

  private setDisplay(math: Element, display: "inline" | "block") {
    if(display === "block" && math.parentElement?.closest("caption, figcaption")) return false
    const block = this.textBlockAt(math.parentNode)
    const selection = document.getSelection()!
    const selected = this.selectedMath === math
    const anchor = selection.anchorNode, focus = selection.focusNode
    const anchorOffset = selection.anchorOffset, focusOffset = selection.focusOffset
    // Canvas and Slides keep MathML in an HTML layout item. Keep the same
    // item when toggling a formula that occupies the whole paragraph.
    const layoutParagraph = block?.localName === "p" && math.parentNode === block && this.isSpatialItem(block)
      && Array.from(block.childNodes).every(node => node === math || node.nodeType === Node.COMMENT_NODE
        || node instanceof Text && !node.data.trim()) ? block : null
    if(layoutParagraph) this.transferSpatialPlacement(math, layoutParagraph)
    else if(display === "block" && block) {
      // Split only the ancestor path around the formula, moving authored nodes
      // so comments, custom elements, and their identity survive conversion.
      const parent = block.parentElement
      if(!parent || !this.editor.schema.canInsert(parent, math, indexOf(block) + 1)) return false
      while(math.parentElement !== parent) {
        const wrapper = math.parentElement!
        const right = cloneWithoutEditorMarkers(wrapper, false) as Element
        while(math.nextSibling) right.append(math.nextSibling)
        wrapper.after(math)
        for(const node of [...Array.from(wrapper.childNodes), ...Array.from(right.childNodes)]) {
          if(node instanceof Text && !node.length) node.remove()
        }
        if(right.hasChildNodes()) math.after(right)
        if(!wrapper.hasChildNodes()) wrapper.remove()
      }
    }
    else if(display === "inline" && !block) {
      const paragraph = document.createElement("p")
      if(!math.parentElement || !this.editor.schema.canInsert(math.parentElement, paragraph, indexOf(math))) return false
      if(this.isSpatialItem(math)) this.transferSpatialPlacement(math, paragraph)
      math.before(paragraph)
      paragraph.append(math)
    }
    math.setAttribute("display", display)
    if(selected) $.selectElement(math)
    else if(anchor && focus && math.contains(anchor) && math.contains(focus)) {
      selection.setBaseAndExtent(anchor, anchorOffset, focus, focusOffset)
    }
    return true
  }

  create(structure?: string, onTarget?: (target: Element) => void) {
    if(structure !== undefined && !mathStructureOptions.some(option => option.command === `structure:${structure}`)) return null
    const math = mathElement("math", mathElement("mrow"))
    math.setAttribute("display", "block")
    if(structure) {
      const range = document.createRange()
      range.selectNodeContents(math.firstChild!)
      range.collapse(true)
      this.insertStructure(range, structure, false, false, onTarget)
    }
    return math
  }

  insert(structure?: string) {
    if(this.editor.options.reader && (!this.editor.features.mark.readerMarks?.().has("math")
      || !document.getSelection()?.isCollapsed || !this.textBlockAt(document.getSelection()?.anchorNode ?? null))) return false
    if(structure !== undefined && !mathStructureOptions.some(option => option.command === `structure:${structure}`)) return false
    const selected = this.editor.features.selection.captureSelectedElement ?? $.selectedElement
    if(selected && selected !== document.body && document.body.contains(selected)) {
      document.body.focus({preventScroll: true})
      if(!document.body.contains(selected)) return false
      this.editor.features.selection.selectElement(selected)
      let target: Element | undefined
      const math = this.create(structure, element => target = element)!
      this.editor.features.manipulation.insert(math)
      if(!math.isConnected) return false
      $.move(target ?? math.firstChild!, 0)
      this.changed(true)
      return true
    }
    if(this.activeMath) return false
    const selection = document.getSelection()
    if(!selection?.rangeCount || !selection.isCollapsed || !selection.anchorNode
      || !document.body.contains(selection.anchorNode)) return false
    let container = selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode.parentElement
    while(container && container !== document.body) {
      if(container.localName.includes("-") || container.hasAttribute("is")) {
        if(this.editor.positioning.isSurface(container)) break
        return false
      }
      if(container.namespaceURI !== document.body.namespaceURI) return false
      container = container.parentElement
    }
    // Activate designMode before creating an empty MathML caret. Focusing the
    // frame for the first time afterwards can canonicalize it to a prose gap.
    const anchor = selection.anchorNode, offset = selection.anchorOffset
    document.body.focus({preventScroll: true})
    if(!anchor.isConnected || !document.body.contains(anchor)) return false
    selection.setBaseAndExtent(anchor, Math.min(offset, anchor instanceof Text ? anchor.length : anchor.childNodes.length), anchor, Math.min(offset, anchor instanceof Text ? anchor.length : anchor.childNodes.length))
    this.editor.features.manipulation.ensureTextBlock()
    if(!this.textBlockAt(selection.anchorNode)) return false
    const math = mathElement("math", mathElement("mrow"))
    if((this.editor.options.reader || this.editor.features.board.active) && !this.editor.features.manipulation.allowsInsertionAt([math])) return false
    selection.getRangeAt(0).insertNode(math)
    $.move(math.firstChild!, 0)
    if(structure) this.insertStructure(selection.getRangeAt(0).cloneRange(), structure)
    this.changed(true)
    return true
  }

  private canRemove(math: Element) {
    return this.editor.allows("delete", math) || Boolean(this.textBlockAt(math.parentNode)
      && this.editor.allows("removeInlineFormula", math))
  }

  execute(command: string): boolean {
    const math = this.activeMath
    if(!math) return false
    if(command.startsWith("keyboard:")) {
      this.validateCommand()
      const inputCommand = command.slice(9)
      if(inputCommand === "delete:backward" && this.commandText !== null) {
        this.commandText ? this.commandText = this.commandText.slice(0, -1) : this.dismissCommand()
        this.refresh()
        return true
      }
      const editingWord = inputCommand.startsWith("delete:") || inputCommand.startsWith("move-extend:")
      if(!editingWord && !inputCommand.startsWith("display:")) this.input?.commit(inputCommand.startsWith("move:"))
      if(!inputCommand.startsWith("display:")) this.dismissCommand()
      const result = this.execute(/^text:[\p{L}\p{Nl}]$/u.test(inputCommand) ? `identifier:${inputCommand.slice(5)}` : inputCommand)
      if(!editingWord) this.input?.suppress()
      return result
    }
    const fragment = command.startsWith("mathml:") ? parseMathFragment(command.slice(7)) : null
    if(command.startsWith("mathml:") && !fragment) return false
    this.marked.add(math)
    if(command === "exit") {
      this.dismissCommand()
      const point = mathOutsidePoint(math, true)!
      $.move(point.node, point.offset)
      this.changed()
      return true
    }
    if(command === "display:inline" || command === "display:block") {
      if(!this.setDisplay(math, command === "display:block" ? "block" : "inline")) return false
      this.changed()
      return true
    }
    if(command === "delete:backward" || command === "delete:forward") {
      // Double-click selects the node. Select All spans its contents. Both
      // paint the same whole-formula selection, unlike a range inside a slot.
      const selection = document.getSelection()
      if(!selection?.rangeCount) return false
      const range = selection.getRangeAt(0)
      const selected = this.selectedMath === math
      const contents = !range.collapsed && range.startContainer === math && range.startOffset === 0
        && range.endContainer === math && range.endOffset === math.childNodes.length
      if((selected || contents) && this.canRemove(math)) {
        const point = before(math)
        math.remove()
        $.move(...point)
        this.changed()
        return true
      }
      if(selected) return false
    }
    const range = this.editRange()
    if(!range) return false
    const fences = !range.collapsed && !command.startsWith("delete:") ? this.fenceRows(range) : []
    let result = false
    if(command.startsWith("mathml:")) {
      if(fragment) result = this.insertNodes(range, Array.from(fragment.childNodes).map(node => document.importNode(node, true)))
    }
    else if(command.startsWith("text:")) result = this.typeText(range, command.slice(5))
    else if(command.startsWith("identifier:")) {
      const text = command.slice(11)
      if(/^[\p{L}\p{Nl}]+$/u.test(text)) {
        const styles = this.pendingStyles()
        const identifier = mathElement("mi", text)
        identifier.setAttribute("mathvariant", "italic")
        if(styles) this.writeFormatting(identifier, styles)
        result = this.insertNodes(range, [identifier])
        if(result) {
          $.move(identifier.firstChild!, text.length)
          if(styles) {
            this.typingStyles = styles
            this.typingPoint = [identifier.firstChild!, text.length]
          }
        }
      }
    }
    else if(command.startsWith("structure:")) result = this.insertStructure(range, command.slice(10))
    else if(command.startsWith("function:")) result = this.insertFunction(range, command.slice(9))
    else if(command === "delete:backward" || command === "delete:forward") result = this.delete(range, command.endsWith("backward"))
    else if(command.startsWith("move:")) result = this.move(command.slice(5), false)
    else if(command.startsWith("move-extend:")) result = this.move(command.slice(12), true)
    if(result) { this.repairFences(fences); this.changed() }
    return result
  }

  private editRange(target?: Range) {
    const math = this.activeMath
    const selection = document.getSelection()
    if(!math || !selection?.rangeCount) return null
    if(!target && this.selectedMath === math) {
      $.move(math, math.childNodes.length)
    }
    let range = target ?? selection.getRangeAt(0).cloneRange()
    if(!math.contains(range.startContainer) || !math.contains(range.endContainer)) return null
    // Foreign and unfamiliar subtrees remain atomic. Never reinterpret them.
    for(const endpoint of [range.startContainer, range.endContainer]) {
      let element = endpoint instanceof Element ? endpoint : endpoint.parentElement
      while(element && element !== math) {
        if(element.namespaceURI !== MATH_NAMESPACE || element.localName.includes("-")
          || !(mathRowNames.has(element.localName) || mathTokenNames.has(element.localName)
            || mathArity[element.localName] || ["mtable", "mtr", "semantics"].includes(element.localName))) return null
        if(element.localName === "semantics" && !element.firstElementChild?.contains(endpoint)) return null
        if(mathArity[element.localName] && element.children.length !== mathArity[element.localName]) return null
        element = element.parentElement
      }
    }
    // Validate insertion feasibility before deleting selected text or splitting
    // a token. Unsupported commands must be mutation-free.
    const start = range.startContainer
    const token = start instanceof Text ? start.parentElement : plainToken(start) ? start : null
    if(token && (!plainToken(token) || token.childNodes.length > 1 || !token.parentElement
      || !(mathRowNames.has(token.parentElement.localName) || mathArity[token.parentElement.localName]
        || token.parentElement.localName === "semantics" && token.parentElement.firstElementChild === token))) return null
    if(!range.collapsed) range = this.siblingRange(range) ?? range
    return range
  }

  /** Native drags often use text endpoints even when they cover entire
   * expressions. Lift equivalent boundaries without changing any content. */
  private siblingRange(range: Range) {
    const common = range.commonAncestorContainer
    if(!isRow(common)) return null
    const lift = (node: Node, offset: number): Point | null => {
      while(node !== common) {
        const length = node instanceof Text ? node.length : node.childNodes.length
        if(offset !== 0 && offset !== length || !node.parentNode) return null
        const point = offset === 0 ? before(node) : after(node)
        node = point[0]
        offset = point[1]
      }
      return [node, offset]
    }
    const start = lift(range.startContainer, range.startOffset)
    const end = lift(range.endContainer, range.endOffset)
    if(!start || !end) return null
    const result = document.createRange()
    result.setStart(...start)
    result.setEnd(...end)
    return result
  }

  /** Only text within one token, or whole sibling expressions, may be removed.
   * Cross-slot selections are deliberately left intact. */
  private removeRange(range: Range): boolean {
    if(range.collapsed) return true
    if(range.startContainer === range.endContainer) {
      const container = range.startContainer
      if(container instanceof Text && container.parentElement && plainToken(container.parentElement)) {
        range.deleteContents()
        return true
      }
      if(isRow(container)) {
        range.deleteContents()
        return true
      }
      if(isMath(container) && mathArity[container.localName] === container.children.length
        && range.endOffset === range.startOffset + 1 && container.childNodes[range.startOffset] instanceof Element) {
        const slot = mathElement("mrow")
        container.childNodes[range.startOffset].replaceWith(slot)
        range.setStart(slot, 0)
        range.collapse(true)
        return true
      }
    }
    return false
  }

  /** Finds an insertion boundary, adding a row only to the argument being
   * edited when a fixed-arity construct needs multiple children there. */
  private insertionPoint(range: Range): Point | null {
    let node = range.startContainer
    let offset = range.startOffset
    const group = fenceEnd([node, offset])
    if(group) {
      this.rowFor(group)
      return after(group)
    }
    if(node instanceof Text) {
      const token = node.parentElement
      if(!token || !plainToken(token) || token.childNodes.length !== 1) return null
      if(offset > 0 && offset < node.length) {
        const tail = token.cloneNode(false) as Element
        tail.removeAttribute("id")
        tail.textContent = node.data.slice(offset)
        node.deleteData(offset, node.length - offset)
        this.rowFor(token)
        token.after(tail)
        return after(token)
      }
      this.rowFor(token)
      return offset === 0 ? before(token) : after(token)
    }
    if(plainToken(node)) {
      this.rowFor(node)
      return offset === 0 ? before(node) : after(node)
    }
    if(isRow(node)) return [node, offset]
    return null
  }

  private rowFor(element: Element) {
    const parent = element.parentElement
    if(parent && isMath(parent) && (mathArity[parent.localName] === parent.children.length
      || parent.localName === "semantics" && parent.firstElementChild === element)) {
      const row = mathElement("mrow")
      element.replaceWith(row)
      row.append(element)
    }
  }

  private insertNodes(range: Range, nodes: Node[], moveCaret = true): boolean {
    if(!nodes.length || !this.removeRange(range)) return false
    const point = this.insertionPoint(range)
    if(!point || !isRow(point[0])) return false
    const [parent, offset] = point
    const reference = parent.childNodes[offset] ?? null
    nodes.forEach(node => parent.insertBefore(node, reference))
    if(moveCaret) $.move(...after(nodes.at(-1)!))
    return true
  }

  private typeText(range: Range, text: string): boolean {
    const styles = this.pendingStyles()
    if(!text || !this.removeRange(range)) return false
    const node = range.startContainer
    if(closingFences[text[0]] && isRow(node) && node.localName === "math" && range.startOffset === 0) {
      const row = node.firstChild
      // Home addresses the formula boundary. Continue in its anonymous
      // outer row so an existing closing bracket is reachable as a sibling.
      if(row instanceof Element && row === node.lastChild && isRow(row) && row.localName === "mrow" && !fencedRow(row)
        && Array.from(row.attributes).every(attribute => attribute.name === "class" && !authoredClassValue(attribute.value))) {
        range.setStart(row, 0)
      }
    }
    const type = mathTokenType(text)
    if(!styles && node instanceof Text && node.parentElement && plainToken(node.parentElement)
      && (node.parentElement.localName === "mtext" || type === "mn" && node.parentElement.localName === type)) {
      node.insertData(range.startOffset, text)
      $.move(node, range.startOffset + text.length)
      return true
    }
    const tokens: Element[] = []
    for(const character of text) {
      const name = mathTokenType(character)
      const previous = tokens.at(-1)
      if(previous?.localName === name && ["mn", "mtext"].includes(name)) previous.textContent += character
      else tokens.push(mathElement(name, character === "-" ? "−" : character))
    }
    if(styles) tokens.forEach(token => this.writeFormatting(token, styles))
    // Moving the selection can flush pending mutations to Yjs. Group the
    // fences before moving the caret so the edit publishes in one step.
    if(!this.insertNodes(range, tokens, false)) return false
    const paired = new Set<Node>()
    for(const token of tokens) {
      if(paired.has(token)) continue
      const group = this.groupTypedFence(token)
      if(group) {
        paired.add(group.firstChild!)
        paired.add(group.lastChild!)
      }
    }
    if(this.spelling) this.input?.recordInput(tokens)
    const last = tokens.at(-1)!
    $.move(...fencePoint([last.firstChild!, last.textContent!.length]))
    if(styles) this.typingPoint = [$.focus!, $.focusOffset]
    return true
  }

  /** A completed fence pair owns a row so native stretching uses only its
   * contents, and a following script takes the whole group as its base. */
  private groupTypedFence(token: Element, affected?: Set<Node>) {
    const text = fenceText(token)
    const forward = Boolean(closingFences[text])
    const pairs = forward ? closingFences : fencePairs
    const opposite = forward ? fencePairs : closingFences
    const parent = token.parentElement
    if(!pairs[text] || !parent || !isRow(parent)) return
    const existingEdge = token !== parent.firstChild && token !== parent.lastChild && fencedRow(parent)
      ? forward ? parent.lastChild : parent.firstChild : null
    const next = (node: Node) => forward ? node.nextSibling : node.previousSibling
    const stack = [pairs[text]]
    let touches = !affected || affected.has(token)
    for(let sibling = next(token); sibling && sibling !== existingEdge; sibling = next(sibling)) {
      touches ||= Boolean(affected?.has(sibling))
      const text = fenceText(sibling)
      if(pairs[text]) stack.push(pairs[text])
      else if(opposite[text]) {
        if(text !== stack.pop()) return
        if(stack.length) continue
        if(!touches) return
        const open = forward ? token : sibling
        const close = forward ? sibling : token
        const row = mathElement("mrow")
        parent.insertBefore(row, open)
        while(row.nextSibling) {
          const next = row.nextSibling
          row.append(next)
          if(next === close) break
        }
        return row
      }
    }
  }

  private fenceRows(range: Range) {
    const rows = new Set<Element>()
    for(const endpoint of [range.startContainer, range.endContainer]) {
      let node: Node | null = endpoint
      while(node && node !== this.activeMath) {
        if(isMath(node) && fencedRow(node)) rows.add(node)
        node = node.parentNode
      }
    }
    return Array.from(rows)
  }

  /** Only anonymous fence rows touched by a removal may be dissolved.
   * Attributed wrappers and fixed-arity argument boundaries stay in place. */
  private repairFences(rows: Element[], caret?: Point) {
    const broken = rows.filter(row => row.isConnected && !fencedRow(row) && row.parentElement && isRow(row.parentElement)
      && Array.from(row.attributes).every(attribute => attribute.name === "class" && !authoredClassValue(attribute.value)))
    if(!broken.length) {
      if(caret) $.move(...caret)
      return
    }
    const selection = document.getSelection()
    const remember = (node: Node | null, offset: number) => {
      const next = node?.childNodes[offset], previous = node?.childNodes[offset - 1]
      return (): Point | null => next?.isConnected ? before(next) : previous?.isConnected ? after(previous)
        : node?.isConnected ? [node, Math.min(offset, node instanceof Text ? node.length : node.childNodes.length)] : null
    }
    const anchor = caret ? remember(...caret) : remember(selection?.anchorNode ?? null, selection?.anchorOffset ?? 0)
    const focus = caret ? anchor : remember(selection?.focusNode ?? null, selection?.focusOffset ?? 0)
    const parents = new Map<Element, Set<Node>>()
    for(const row of broken) {
      const parent = row.parentElement!
      const nodes = Array.from(row.childNodes)
      const affected = parents.get(parent) ?? new Set<Node>()
      nodes.forEach(node => affected.add(node))
      parents.set(parent, affected)
      row.replaceWith(...nodes)
    }
    for(const [parent, affected] of parents) for(const close of Array.from(parent.children)) {
      if(!fencePairs[fenceText(close)]) continue
      // A surviving outer pair already has its own row.
      if(rows.includes(parent) && fencedRow(parent) && close === parent.lastChild) continue
      this.groupTypedFence(close, affected)
    }
    const start = anchor(), end = focus()
    if(caret && start) $.move(...fencePoint(start))
    else if(start && end) selection?.setBaseAndExtent(...fencePoint(start), ...fencePoint(end))
  }

  private insertStructure(range: Range, name: string, select = true, replace = false, onTarget?: (target: Element) => void): boolean {
    const extra = ["sqrt", "cbrt", "coprod", "norm", "floor", "ceil", "angle", "cancel", "bcancel", "xcancel", "box", "overbrace", "underbrace", "overbracket", "underbracket", "overparen", "underparen", "text"]
    if(!mathStructureOptions.some(option => option.command === `structure:${name}`) && !extra.includes(name)) return false
    if(replace && !this.removeRange(range)) return false
    // Preserve selected nodes by moving them, retaining identity and attributes.
    let operand: Node[] = []
    if(!range.collapsed) {
      if(range.startContainer === range.endContainer && isRow(range.startContainer)) {
        operand = Array.from(range.startContainer.childNodes).slice(range.startOffset, range.endOffset)
        range.collapse(true)
      }
      else if(range.startContainer === range.endContainer && range.startContainer instanceof Text
        && range.startContainer.parentElement && plainToken(range.startContainer.parentElement)) {
        const token = range.startContainer.parentElement.cloneNode(false) as Element
        token.removeAttribute("id")
        token.textContent = range.toString()
        if(!this.removeRange(range)) return false
        operand = [token]
      }
      else return false
    }
    const point = this.insertionPoint(range)
    if(!point || !isRow(point[0])) return false
    const [parent, offset] = point
    const previous = parent.childNodes[offset - 1]
    if(!replace && !operand.length && ["frac", "square", "sup", "sub"].includes(name) && previous instanceof Element
      && previous.namespaceURI === MATH_NAMESPACE && (name !== "frac" || previous.localName !== "mo")) operand = [previous]
    const first = mathElement("mrow")
    const second = mathElement("mrow")
    let node: Element
    let target: Element = first
    const operators: Record<string, string> = {sum: "∑", prod: "∏", int: "∫", coprod: "∐", bigcup: "⋃", bigcap: "⋂"}
    if(name === "frac" || name === "binom") {
      node = mathElement("mfrac", first, second)
      if(name === "binom") {
        node.setAttribute("linethickness", "0")
        node = mathElement("mrow", mathElement("mo", "("), node, mathElement("mo", ")"))
      }
      if(operand.length) target = second
    }
    else if(["sup", "sub", "square"].includes(name)) {
      node = mathElement(name === "sub" ? "msub" : "msup", first, second)
      target = operand.length ? second : first
      if(name === "square") second.append(mathElement("mn", "2"))
    }
    else if(name === "root") { node = mathElement("mroot", first, second); target = second }
    else if(name === "sqrt") node = mathElement("msqrt", first)
    else if(name === "cbrt") node = mathElement("mroot", first, mathElement("mn", "3"))
    else if(["abs", "paren", "norm", "floor", "ceil", "angle"].includes(name)) {
      const fences: Record<string, [string, string]> = {abs: ["|", "|"], paren: ["(", ")"], norm: ["‖", "‖"], floor: ["⌊", "⌋"], ceil: ["⌈", "⌉"], angle: ["⟨", "⟩"]}
      node = mathElement("mrow", mathElement("mo", fences[name][0]), first, mathElement("mo", fences[name][1]))
    }
    else if(["cancel", "bcancel", "xcancel", "box"].includes(name)) {
      node = mathElement("menclose", first)
      node.setAttribute("notation", {cancel: "updiagonalstrike", bcancel: "downdiagonalstrike", xcancel: "updiagonalstrike downdiagonalstrike", box: "box"}[name]!)
    }
    else if(/^(over|under)(brace|bracket|paren)$/.test(name)) {
      const over = name.startsWith("over")
      const glyphs: Record<string, string> = {overbrace: "⏞", underbrace: "⏟", overbracket: "⎴", underbracket: "⎵", overparen: "⏜", underparen: "⏝"}
      const decoration = mathElement(over ? "mover" : "munder", first, mathElement("mo", glyphs[name]))
      decoration.setAttribute(over ? "accent" : "accentunder", "true")
      node = mathElement(over ? "mover" : "munder", decoration, second)
      target = second
    }
    else if(name === "text") {
      if(operand.some(node => !(node instanceof Text) && !plainToken(node))) return false
      node = mathElement("mtext", operand.map(node => node.textContent).join(""))
      target = node
      operand.forEach(node => node.parentNode?.removeChild(node))
      operand = []
    }
    else if(name === "matrix") {
      const table = mathElement("mtable",
        mathElement("mtr", mathElement("mtd", first), mathElement("mtd", second)),
        mathElement("mtr", mathElement("mtd", mathElement("mrow")), mathElement("mtd", mathElement("mrow"))))
      node = mathElement("mrow", mathElement("mo", "["), table, mathElement("mo", "]"))
    }
    else node = mathElement(name === "int" ? "msubsup" : "munderover", mathElement("mo", operators[name]), first, second)
    parent.insertBefore(node, operand[0]?.parentNode === parent ? operand[0] : parent.childNodes[offset] ?? null)
    first.append(...operand)
    onTarget?.(target)
    if(select) {
      if(name === "text") $.move(node.firstChild ?? node, node.firstChild instanceof Text ? node.firstChild.length : 0)
      else if(name === "square" && operand.length) $.move(...after(node))
      else $.move(target, target.childNodes.length)
    }
    return true
  }

  private insertFunction(range: Range, name: string) {
    if(!/^[\p{L}]+$/u.test(name)) return false
    const identifier = mathElement("mi", name)
    identifier.setAttribute("mathvariant", "normal")
    const argument = mathElement("mrow")
    if(!this.insertNodes(range, [identifier, mathElement("mo", "\u2061"), mathElement("mrow", mathElement("mo", "("), argument, mathElement("mo", ")"))])) return false
    $.move(argument, 0)
    return true
  }

  private delete(range: Range, backward: boolean): boolean {
    if(!range.collapsed) {
      const fences = this.fenceRows(range)
      if(!this.removeRange(range)) return false
      this.repairFences(fences, [range.startContainer, range.startOffset])
      return true
    }
    const node = range.startContainer
    const offset = range.startOffset
    if(node instanceof Text && node.parentElement && plainToken(node.parentElement)) {
      const length = backward ? [...node.data.slice(0, offset)].at(-1)?.length ?? 0 : [...node.data.slice(offset)][0]?.length ?? 0
      if(length) {
        const start = backward ? offset - length : offset
        const fences = length === node.length ? this.fenceRows(range) : []
        node.deleteData(start, length)
        if(!node.length && node.parentElement!.childNodes.length === 1) {
          const token = node.parentElement!
          const parent = token.parentElement!
          if(isRow(parent)) {
            const point = before(token)
            token.remove()
            this.repairFences(fences, point)
          }
          else {
            const row = mathElement("mrow")
            token.replaceWith(row)
            $.move(row, 0)
          }
        }
        else $.move(node, start)
        return true
      }
    }
    // Backspace in an empty script undoes adding that script, preserving the
    // base itself (including its attributes and any nested structure).
    if(backward && offset === 0) {
      let slot = node instanceof Text && !node.length && node.parentElement && plainToken(node.parentElement)
        ? node.parentElement : node instanceof Element && !node.childNodes.length && (isRow(node) || plainToken(node)) ? node : null
      while(slot?.parentElement && isRow(slot.parentElement) && slot.parentElement.childNodes.length === 1) slot = slot.parentElement
      const script = slot?.parentElement
      if(script && isMath(script) && ["msup", "msub"].includes(script.localName)
        && script.childNodes.length === 2 && script.children.length === 2 && script.lastElementChild === slot) {
        const base = script.firstElementChild!
        this.rowFor(script)
        script.replaceWith(base)
        $.move(...after(base))
        return true
      }
    }
    if(backward && this.backspaceStructureStart(node, offset)) return true
    // Other empty arguments retain their fixed-arity parent.
    if(isRow(node) && !node.childNodes.length) return this.move(backward ? "left" : "right", false)
    const point = this.insertionPoint(range)
    if(!point) return false
    const candidate = point[0].childNodes[point[1] + (backward ? -1 : 0)]
    if(!candidate) return this.move(backward ? "left" : "right", false)
    if(candidate instanceof Element) {
      // The visible edge of a paired row is its parenthesis, even though the
      // shared navigation/insertion stop sits outside the completed group.
      let group = candidate
      while(isMath(group) && ["mrow", "mstyle"].includes(group.localName) && !fencedRow(group)) {
        const edge = backward ? group.lastChild : group.firstChild
        if(!(edge instanceof Element)) break
        group = edge
      }
      if(fencedRow(group)) {
        const token = (backward ? group.lastElementChild : group.firstElementChild)!
        if(token.childNodes.length !== 1 || !(token.firstChild instanceof Text)) return false
        $.move(token.firstChild, backward ? token.firstChild.length : 0)
        return this.delete(document.getSelection()!.getRangeAt(0), backward)
      }
      if(plainToken(candidate) && candidate.firstChild instanceof Text && candidate.textContent) {
        $.move(candidate.firstChild, backward ? candidate.firstChild.length : 0)
        return this.delete(document.getSelection()!.getRangeAt(0), backward)
      }
      if(plainToken(candidate) && !candidate.textContent) {
        const next = before(candidate)
        candidate.remove()
        $.move(...next)
      }
      else $.selectElement(candidate)
      return true
    }
    return false
  }

  private backspaceStructureStart(node: Node, offset: number) {
    if(offset !== 0) return false
    for(let child = node; child.parentElement; child = child.parentElement) {
      const parent = child.parentElement
      if(!isMath(parent) || parent.localName === "math") return false
      if(child instanceof Element && ["mfrac", "mroot"].includes(parent.localName)
        && parent.children.length === mathArity[parent.localName]) {
        const previous = child.previousElementSibling
        if(previous) $.move(...this.stops(previous).at(-1)!)
        else $.selectElement(parent)
        return true
      }
      let previous = child.previousSibling
      while(previous?.nodeType === Node.COMMENT_NODE || isRow(parent) && previous instanceof Text && !previous.data.trim()) {
        previous = previous.previousSibling
      }
      if(previous) return false
      if(parent.localName === "msqrt") {
        $.selectElement(parent)
        return true
      }
      if(!plainToken(parent) && !isRow(parent)) return false
    }
    return false
  }

  /** Derive visual caret stops afresh, traversing known containers and treating
   * everything else as one opaque expression. */
  private stops(root: Element, horizontalFocus?: Node): Point[] {
    const points: Point[] = []
    const visit = (element: Element, enter = false) => {
      if(plainToken(element) && element.childNodes.length === 1 && element.firstChild instanceof Text) {
        let offset = 0
        if(enter) points.push([element.firstChild, 0])
        for(const character of element.firstChild.data) { offset += character.length; points.push([element.firstChild, offset]) }
      }
      else if(isMath(element) && (mathRowNames.has(element.localName) || mathArity[element.localName]
        || ["mtable", "mtr", "semantics"].includes(element.localName))) {
        if(!element.children.length) points.push([element, 0])
        let children = element.localName === "semantics" ? Array.from(element.children).slice(0, 1) : Array.from(element.children)
        if(horizontalFocus) {
          // Follow the current visual lane. Stacked arguments remain reachable
          // with Up/Down and Tab, but are not horizontal neighbors.
          const active = children.find(child => child.contains(horizontalFocus))
          if(["mfrac", "mover", "munder", "munderover", "mtable"].includes(element.localName)) {
            children = children.length ? [active ?? children[0]] : []
          }
          else if(element.localName === "msubsup" && children.length === 3) {
            children = [children[0], active && active !== children[0] ? active : children[2]]
          }
          else if(element.localName === "mroot" && children.length === 2) children.reverse()
        }
        children.forEach((child, index) => {
          const transparent = isMath(child) && ["mrow", "mstyle"].includes(child.localName)
          if(isMath(child)) visit(child, Boolean(mathArity[element.localName]) || element.localName === "mtr" || enter && index === 0)
          if(isRow(element) && !transparent && !plainToken(child)) points.push(after(child))
        })
      }
    }
    // Only the formula itself has an independent leading boundary. Starting
    // at an argument/cell wrapper would let typing bypass its empty slot.
    if(root.localName === "math") points.push([root, 0])
    visit(root, root.localName !== "math")
    return points.length ? points.map(fencePoint).filter(([node, offset], index, all) => !index || node !== all[index - 1][0] || offset !== all[index - 1][1]) : [[root, 0]]
  }

  /** Enter at the same live stop used by Home/End and pointer hit testing. */
  enter(root: Element, atEnd = false) {
    if(mathRoot(root) !== root) return
    const points = this.stops(root)
    $.move(...(atEnd ? points.at(-1)! : points[0]))
  }

  private move(direction: string, extend: boolean): boolean {
    const root = this.activeMath
    const selection = document.getSelection()
    if(!root || !selection?.focusNode) return false
    const [node, offset] = fencePoint([selection.focusNode, selection.focusOffset])
    let point: Point | undefined
    if(direction === "up" || direction === "down") {
      let element = node instanceof Element ? node : node.parentElement
      while(element && element !== root) {
        const parent = element.parentElement
        if(parent && isMath(parent) && mathArity[parent.localName]) {
          const children = Array.from(parent.children)
          const index = children.indexOf(element)
          if(children.length !== mathArity[parent.localName]) return false
          const order = ["msup", "mover", "mroot"].includes(parent.localName) ? [1, 0]
            : parent.localName === "msubsup" && index !== 0 ? [2, 1]
            : ["msubsup", "munderover"].includes(parent.localName) ? [2, 0, 1] : [0, 1]
          const target = children[order[order.indexOf(index) + (direction === "up" ? -1 : 1)]]
          if(target) { point = this.stops(target)[0]; break }
        }
        if(parent?.localName === "mtr" && element.localName === "mtd") {
          const row = direction === "up" ? parent.previousElementSibling : parent.nextElementSibling
          const cell = row?.children[Array.from(parent.children).indexOf(element)]
          if(cell?.localName === "mtd") { point = this.stops(cell)[0]; break }
        }
        element = parent
      }
    }
    else {
      const points = this.stops(root, direction === "left" || direction === "right" ? node : undefined)
      if(direction === "start") point = [root, 0]
      else if(direction === "end") point = points.at(-1)
      else if(direction === "left" || direction === "right") {
        let index = points.findIndex(([candidate, position]) => candidate === node && position === offset)
        if(index < 0 && node instanceof Element && offset === 0) {
          index = points.findIndex(([candidate, position]) => node.contains(candidate) && position === 0)
        }
        if(index >= 0) point = points[index + (direction === "left" ? -1 : 1)]
        else {
          const range = document.createRange()
          range.setStart(node, offset)
          range.collapse(true)
          point = direction === "left"
            ? points.filter(([candidate, position]) => range.comparePoint(candidate, position) < 0).at(-1)
            : points.find(([candidate, position]) => range.comparePoint(candidate, position) > 0)
        }
        if(!point) {
          const outside = mathOutsidePoint(root, direction !== "left")!
          point = [outside.node, outside.offset]
        }
      }
    }
    if(!point) return false
    if(extend) selection.extend(...point)
    else $.move(...point)
    return true
  }

  private keydown(event: KeyboardEvent) {
    const root = this.activeMath
    // A circumflex dead key can already carry isComposing on macOS. Resolve
    // the shortcut before the IME guard, and retain only its live script slot
    // so the following composed character is not silently discarded.
    const deadPower = event.key === "Dead" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
      && ["Backquote", "IntlBackslash"].includes(event.code)
    const continuingDeadPower = this.atDeadPowerPoint()
    if(!root) return
    if(!deadPower && (event.isComposing || continuingDeadPower && event.keyCode === 229)) {
      if(continuingDeadPower) event.stopImmediatePropagation()
      return
    }
    if(event.key === "Tab" && !event.altKey && !event.ctrlKey && !event.metaKey
      && this.editor.features.selection.captureSelectedElement === root) {
      event.preventDefault()
      event.stopImmediatePropagation()
      if(!event.repeat) this.editor.postHostMessage({type: mathKeyboardTabEvent, detail: {backward: event.shiftKey}})
      return
    }
    this.marked.add(root)
    const apple = isOnApple()
    const primary = !event.altKey && !event.getModifierState("AltGraph")
      && (apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)
    const letter = event.key.toLowerCase()
    if(primary && (letter === "z" || letter === "y" && !event.shiftKey && !apple)) {
      this.editor.features.history.activeListeners.keydown?.(event)
      if(event.defaultPrevented) { event.stopImmediatePropagation(); this.changed() }
      return
    }
    if(primary && !event.shiftKey && letter === "a") {
      event.preventDefault()
      event.stopImmediatePropagation()
      document.getSelection()?.setBaseAndExtent(root, 0, root, root.childNodes.length)
      this.changed()
      return
    }
    if(!deadPower && (event.metaKey || event.ctrlKey || event.altKey)
      && !(event.getModifierState("AltGraph") && event.key.length === 1)) {
      // Leave browser shortcuts and native editing defaults uncanceled, but
      // prevent the general selection/history/deletion listeners claiming them.
      if(["a", "z", "y", "backspace", "delete", "enter", "escape", "tab", "home", "end",
        "arrowleft", "arrowright", "arrowup", "arrowdown"].includes(letter)) event.stopImmediatePropagation()
      return
    }
    if(event.shiftKey && ["Backspace", "Delete", "Enter", "Escape"].includes(event.key)) {
      event.stopImmediatePropagation()
      return
    }
    const key = deadPower ? "^" : event.key
    if(continuingDeadPower && !deadPower && key.length === 1) {
      // Some layouts deliver the continuation as both keydown and text input.
      event.stopImmediatePropagation()
      return
    }
    const handled = key.length === 1 || key in directions || editingKeys.includes(key)
    if(!handled) return
    this.deadPowerPoint = null
    event.preventDefault()
    event.stopImmediatePropagation()
    this.validateCommand()
    if(!event.shiftKey && this.input?.keydown(key)) return
    if(this.commandText !== null) {
      if(key === "Escape") this.dismissCommand()
      else if(key === "Backspace") this.commandText ? this.commandText = this.commandText.slice(0, -1) : this.dismissCommand()
      else if([" ", "Tab", "Enter"].includes(key)) {
        const command = mathCommandAliases[this.commandText]
        this.dismissCommand()
        if(command) this.execute(command)
      }
      else if(/^[a-zA-Z]$/.test(key)) this.commandText += key
      else this.dismissCommand()
      this.refresh()
      return
    }
    if(key === "\\" && !(document.getSelection()?.focusNode?.parentElement?.closest("mtext"))) {
      this.commandText = ""
      this.commandRange = this.editRange()
      this.refresh()
    }
    else if(key in directions) { if(!event.shiftKey) this.input?.commit(true); this.move(directions[key], event.shiftKey); this.changed() }
    else if(key === "Tab") { this.moveSlot(event.shiftKey); this.changed() }
    else if(key === "Enter" || key === "Escape") this.execute("exit")
    else if(key === "Backspace" || key === "Delete") this.execute(`delete:${key === "Backspace" ? "backward" : "forward"}`)
    else {
      this.typeInput(key)
      const selection = document.getSelection()
      if(deadPower && selection?.isCollapsed && selection.focusNode) this.deadPowerPoint = [selection.focusNode, selection.focusOffset]
    }
  }

  private atDeadPowerPoint() {
    const selection = document.getSelection()
    if(this.deadPowerPoint && (!this.activeMath || !selection?.isCollapsed
      || selection.focusNode !== this.deadPowerPoint[0] || selection.focusOffset !== this.deadPowerPoint[1])) this.deadPowerPoint = null
    return this.deadPowerPoint !== null
  }

  private captureDeadPowerComposition() {
    const point = this.deadPowerPoint
    if(!point || this.deadPowerInput) return
    this.deadPowerPoint = null
    const [slot, offset] = point
    const root = mathRoot(slot)
    const input = document.createElement("textarea")
    localizeControl(input, () => input.setAttribute("aria-label", t("Formula exponent input")))
    input.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none"
    this.deadPowerInput = input
    this.deadPowerTarget = point
    const finish = (text: string | null) => {
      if(this.deadPowerInput !== input) return false
      this.deadPowerInput = null
      this.deadPowerTarget = null
      input.remove()
      // A click elsewhere, deletion, or remote replacement must not restore
      // an obsolete selection or insert into content that changed meanwhile.
      if(text === null || !slot.isConnected || mathRoot(slot) !== root || slot.childNodes.length || offset !== 0) return false
      document.body.focus({preventScroll: true})
      $.move(slot, offset)
      if(text) this.typeInput(text)
      else {
        this.editor.features.selection.processSelection(undefined, {scrollIntoView: false})
        this.refresh()
      }
      return true
    }
    input.addEventListener("compositionend", event => finish(deadPowerText(event.data)))
    input.addEventListener("blur", () => finish(null))
    input.addEventListener("keydown", event => {
      if(event.isComposing || event.keyCode === 229) return
      if((event.key in directions || editingKeys.includes(event.key)) && finish("")) this.keydown(event)
    })
    // Keep focus until the continuation arrives, including when a layout
    // sends the bare circumflex as a separate input.
    input.addEventListener("input", event => {
      if((event as InputEvent).isComposing) return
      const text = deadPowerText(input.value)
      if(text) finish(text)
    })
    this.editor.addAppendix(input)
    // Chrome ignores cancellation of dead-key composition and its beforeinput
    // events. Move native composition to the appendix before it writes text.
    input.focus({preventScroll: true})
  }

  private cancelDeadPowerComposition() {
    const input = this.deadPowerInput
    this.deadPowerPoint = null
    this.deadPowerInput = null
    this.deadPowerTarget = null
    input?.remove()
  }

  private typeInput(text: string) {
    const selection = document.getSelection()
    const focus = selection?.focusNode
    if(focus?.parentElement?.closest("mtext")) return this.execute(`text:${text}`)
    if(this.input?.beforeInput(text)) return true
    if(selection?.isCollapsed && this.editRange()) {
      const previous = focus instanceof Text && selection.focusOffset === focus.length ? focus.parentElement
        : focus instanceof Element ? focus.childNodes[selection.focusOffset - 1] : null
      const merged = ({"<=": "≤", ">=": "≥", "!=": "≠", ":=": "≔", "=>": "⇒", "≤>": "⇔", "||": "‖"} as Record<string, string>)[`${previous?.textContent}${text}`]
      if(merged && previous instanceof Element && plainToken(previous) && previous.localName === "mo") {
        previous.textContent = merged
        $.move(previous.firstChild!, merged.length)
        this.changed()
        return true
      }
    }
    const structure = text === "^" ? "sup" : text === "_" ? "sub" : text === "/" ? "frac" : null
    this.spelling = true
    try {
      return this.execute(structure ? `structure:${structure}` : `text:${text === "*" ? "·" : text}`)
    }
    finally { this.spelling = false }
  }

  private setHovered(element: Element | null) {
    if(element === this.hovered) return
    if(this.hovered) clearPresentationState(this.hovered, "math-hovered")
    this.hovered = element
    setPresentationState(element, "math-hovered")
    this.scheduleRefresh()
  }

  private hover(event: PointerEvent) {
    let target = event.target instanceof Element ? event.target : null
    const root = target && this.accepts(event) ? mathRoot(target) : null
    // Native MathML hit testing can report MATH for all of its arguments.
    // Resolve the deepest rendered child under the pointer from the live DOM.
    if(root && target === root) {
      const geometry = this.formulaGeometry(root)
      const {x, y} = geometry?.box.toLocal.transformPoint({x: event.clientX, y: event.clientY}) ?? {x: event.clientX, y: event.clientY}
      target = Array.from(root.querySelectorAll("*")).reverse().find(element => {
        if(!isMath(element) || mathRoot(element) !== root) return false
        const rect = this.formulaRect(element, geometry)
        return rect.width > 0 && rect.height > 0 && x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom
      }) ?? root
    }
    let position: Element | null = null
    if(root && !target!.closest('[contenteditable="false"]')) {
      for(let element = target; element && element !== root; element = element.parentElement) {
        if(!isMath(element)) continue
        const parent = element.parentElement
        if(parent && isMath(parent) && (mathArity[parent.localName] || parent.localName === "msqrt" || element.localName === "mtd")) {
          position = element
          break
        }
        // Containers only highlight as arguments above, never as a whole formula.
        if(!position && isToken(element)) position = element
      }
    }
    this.setHovered(position)
  }

  private pointerdown(event: PointerEvent) {
    if(event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || !(event.target instanceof Node)) return
    if(this.drag?.root.isConnected && this.drag.pointerId !== event.pointerId || event.pointerType === "touch" && event.isPrimary === false) return
    const root = mathRoot(event.target)
    if(!root) return
    const geometry = this.formulaGeometry(root)
    const boundary = mathBoundaryPoint(root, event.clientX, event.clientY, geometry?.box)
    if(boundary && !geometry) return
    event.preventDefault()
    event.stopImmediatePropagation()
    this.dismissCommand()
    const point = geometry?.box.toLocal.transformPoint({x: event.clientX, y: event.clientY}) ?? {x: event.clientX, y: event.clientY}
    const nearest: Point = boundary ? [boundary.node, boundary.offset] : this.nearestPoint(root, point.x, point.y, geometry)
    if(event.shiftKey && document.getSelection()?.rangeCount) document.getSelection()?.extend(...nearest)
    else $.move(...nearest)
    if(!boundary) this.drag = {root, pointerId: event.pointerId}
    this.changed()
  }

  private nearestPoint(root: Element, x: number, y: number, geometry?: FormulaGeometry): Point {
    const points = this.stops(root)
    // The formula's leading boundary can share the empty row's geometry.
    // A click inside an empty formula should enter its existing row.
    const candidates = points.length > 1 && emptyMath(root) ? points.slice(1) : points
    let nearest: Point = [root, 0]
    let distance = Infinity
    candidates.forEach(point => {
      // Once the pointer passes a script's edge, address the containing row,
      // rather than the visually nearby final character inside the script.
      let element = point[0] instanceof Element ? point[0] : point[0].parentElement
      while(element && element !== root) {
        const parent = element.parentElement
        if(parent && ["msub", "msup", "msubsup"].includes(parent.localName)
          && element !== parent.firstElementChild) {
          const bounds = this.formulaRect(element, geometry)
          const rtl = getComputedStyle(parent).direction === "rtl"
          if(bounds.width && (rtl ? x < bounds.left - 1 : x > bounds.right + 1)) return
        }
        element = parent
      }
      const rect = this.pointRect(point, false, geometry)
      const value = Math.abs(x - rect.left) + Math.abs(y - (rect.top + rect.height / 2)) * 2
      if(value < distance) { distance = value; nearest = point }
    })
    return nearest
  }

  private moveSlot(backward: boolean) {
    const root = this.activeMath
    const focus = document.getSelection()?.focusNode
    if(!root || !focus) return
    let element = focus instanceof Element ? focus : focus.parentElement
    while(element && element !== root) {
      const parent = element.parentElement
      if(parent && (mathArity[parent.localName] || parent.localName === "mtr")) {
        const next = backward ? element.previousElementSibling : element.nextElementSibling
        if(next) { $.move(...this.stops(next)[0]); return }
        if(parent.localName === "mtr" && parent.parentElement?.localName === "mtable") {
          const row = backward ? parent.previousElementSibling : parent.nextElementSibling
          const cell = backward ? row?.lastElementChild : row?.firstElementChild
          if(cell?.localName === "mtd") { $.move(...this.stops(cell)[0]); return }
          $.move(...(backward ? before(parent.parentElement) : after(parent.parentElement)))
          return
        }
        if(parent.parentNode) { $.move(...(backward ? before(parent) : after(parent))); return }
      }
      element = parent
    }
    this.move(backward ? "left" : "right", false)
  }

  private clipboard(event: ClipboardEvent, cut: boolean) {
    if(!this.accepts(event) || !this.activeMath || !event.clipboardData) return
    if(this.selectedMath === this.activeMath) return
    const range = this.editRange()
    if(!range || range.collapsed) return
    event.preventDefault()
    event.stopImmediatePropagation()
    const contents = range.cloneContents()
    const wrapper = mathElement("math")
    if(range.startContainer instanceof Text && range.startContainer === range.endContainer && range.startContainer.parentElement) {
      const token = range.startContainer.parentElement.cloneNode(false) as Element
      token.removeAttribute("id")
      token.textContent = range.toString()
      wrapper.append(token)
    }
    else wrapper.append(contents)
    clearEditorMarkerClasses(wrapper)
    event.clipboardData.setData("text/html", wrapper.outerHTML)
    event.clipboardData.setData("text/plain", range.toString())
    if(cut) {
      const fences = this.fenceRows(range)
      if(this.removeRange(range)) {
        this.repairFences(fences, [range.startContainer, range.startOffset])
        this.changed()
      }
    }
  }

  private dismissCommand() { this.commandText = null; this.commandRange = null }

  private validateCommand() {
    if(this.commandText === null) return
    const root = this.activeMath
    const selection = document.getSelection()
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null
    if(!root || !range || !this.commandRange?.startContainer.isConnected || !this.commandRange.endContainer.isConnected
      || !root.contains(this.commandRange.startContainer) || !root.contains(this.commandRange.endContainer)
      || this.commandRange.compareBoundaryPoints(Range.START_TO_START, range) !== 0
      || this.commandRange.compareBoundaryPoints(Range.END_TO_END, range) !== 0) this.dismissCommand()
  }

  private changed(inserted = false) {
    const root = this.activeMath
    if(root?.getAttribute("display") === "block" && this.selectedMath !== root && this.editor.features.selection.captureSelectedElement !== root) {
      this.editor.features.selection.captureElement(root, {preserveNativeSelection: true})
    }
    else this.editor.features.selection.processSelection()
    this.refresh()
    this.editor.postSelectionPath(inserted)
  }

  private scheduleRefresh() {
    if(!this.isEnabled || this.frame !== null) return
    this.frame = requestAnimationFrame(() => { this.frame = null; this.refresh() })
  }

  private clearPresentation() {
    if(hasPresentationState(document.body, "math-structural-caret")) clearPresentationState(document.body, "math-structural-caret")
    this.resizeObserver?.disconnect()
    this.observedRoot = null
    this.marked.forEach(element => {
      clearPresentationState(element, "math-slot")
      clearPresentationState(element, "math-editing")
      clearPresentationState(element, "math-structural-caret")
      clearPresentationState(element, "math-glyph-selected")
    })
    this.marked.clear()
    this.overlay?.remove()
    this.overlay = null
    this.caret = null
  }

  private formulaGeometry(root: Element): FormulaGeometry | undefined {
    const matrices = new WeakMap<Element, DOMMatrix>()
    const box = this.editor.features.transformation.orientedBox(root, matrices)
    if(box) return {box, matrices}
  }

  private formulaRect(element: Element, geometry?: FormulaGeometry) {
    if(!geometry) return element.getBoundingClientRect()
    const {box, matrices} = geometry
    const {corners} = this.editor.features.transformation.boxGeometry(element, false, matrices)
    const points = corners.map(point => box.toLocal.transformPoint(point))
    const left = Math.min(...points.map(point => point.x)), right = Math.max(...points.map(point => point.x))
    const top = Math.min(...points.map(point => point.y)), bottom = Math.max(...points.map(point => point.y))
    return new DOMRect(left, top, right - left, bottom - top)
  }

  /** The shared inline boundary caret uses the same local baseline as the formula caret. */
  rotatedBoundaryCaret(root: Element, start: boolean, inside: boolean, left: boolean) {
    const geometry = this.formulaGeometry(root)
    if(!geometry) return null
    const {box} = geometry
    const rect = this.structuralTextRect(root, start ? 0 : root.childNodes.length, !inside, geometry)
    const height = rect?.height || parseFloat(getComputedStyle(inside ? root : root.parentElement ?? root).fontSize) || 16
    const x = left ? inside ? 2 : -2 : box.width + (inside ? -3 : 1)
    const {x: clientX, y: clientY} = box.toClient.transformPoint({x, y: rect?.top ?? (box.height - height) / 2})
    return {left: fixedClientX(clientX), top: clientY, height, transform: box.styles.transform}
  }

  /** Measure a character at a structural stop without touching authored DOM.
   * A zero-height inline box gives the probe's baseline before and after the
   * insertion, so fractions and radicals cannot inflate the caret height. */
  structuralTextRect(node: Node, offset: number, outside = false, geometry?: FormulaGeometry): DOMRect | null {
    const root = mathRoot(node)
    if(!root) return null
    const actual = geometry ? new DOMRect(0, 0, geometry.box.width, geometry.box.height) : root.getBoundingClientRect()
    if(!actual.height) return null
    const originals = [root, ...root.querySelectorAll("*")]
    if(originals.some(element => !isMath(element) || element.localName.includes("-") || element.hasAttribute("is"))) return null
    const clone = root.cloneNode(true) as Element
    const copies = [clone, ...clone.querySelectorAll("*")]
    const properties = ["font-family", "font-size", "font-style", "font-weight", "line-height", "math-style", "math-depth", "direction", "display", "box-sizing", "padding", "border-top", "border-bottom", "min-width", "min-height"]
    originals.forEach((element, index) => {
      const style = getComputedStyle(element)
      copies[index].removeAttribute("id")
      copies[index].setAttribute("style", properties.map(key => `${key}:${style.getPropertyValue(key)}`).join(";"))
    })
    clone.setAttribute("style", `${clone.getAttribute("style")};display:inline math`)
    const zoom = geometry ? 1 : this.zoom
    const probe = document.createElement("span")
    // The appendix is outside the canvas transform and the slide's CSS zoom.
    // Measure in the formula's layout coordinates when it has its own axes.
    probe.style.cssText = "position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;white-space:nowrap;transform-origin:0 0"
    if(this.editor.positioning.bounded) probe.style.zoom = String(zoom)
    else probe.style.transform = `scale(${zoom})`
    probe.setAttribute("aria-hidden", "true")
    const baseline = document.createElement("span")
    baseline.style.cssText = "display:inline-block;width:0;height:0;padding:0;border:0;vertical-align:baseline"
    probe.append(clone, baseline)
    this.editor.appendix.append(probe)
    try {
      const before = clone.getBoundingClientRect()
      const actualBaseline = actual.top + baseline.getBoundingClientRect().top - before.top
      const element = node instanceof Element ? node : node.parentElement!
      const token = plainToken(element)
      const copy = copies[originals.indexOf(element)]
      // Use the same insertion boundary as typing, including fixed-arity slots
      // and imported multi-character tokens. Native text carets follow bidi text
      // order, which differs from insertion between MathML siblings.
      const container = token ? element.parentElement! : element
      const row = copies[originals.indexOf(container)]
      if(!node.childNodes.length && (node === root || hasPresentationState(element, "math-slot"))) {
        row.setAttribute("style", `${row.getAttribute("style")};display:math;min-width:0;min-height:0`)
      }
      const character = outside ? document.createElement("span") : mathElement("mi", "x")
      if(outside) {
        const style = getComputedStyle(root.parentElement ?? root)
        character.textContent = "x"
        character.setAttribute("style", ["font-family", "font-size", "font-style", "font-weight", "line-height", "direction"]
          .map(key => `${key}:${style.getPropertyValue(key)}`).join(";"))
        probe.insertBefore(character, offset === 0 ? clone : baseline)
      }
      else {
        const insertion = document.createRange()
        insertion.setStart(node instanceof Text ? copy.firstChild! : copy, offset)
        insertion.collapse(true)
        const point = this.insertionPoint(insertion)
        if(!point) return null
        point[0].insertBefore(character, point[0].childNodes[point[1]] ?? null)
      }
      const range = document.createRange()
      range.selectNodeContents(character.firstChild!)
      const rect = range.getBoundingClientRect()
      if(!rect.height) return null
      if(!outside && root.getAttribute("display") === "block" && emptyMath(root)) {
        const height = Math.min(rect.height, actual.height)
        return new DOMRect(actual.left + actual.width / 2, actual.top + (actual.height - height) / 2, 0, height)
      }
      range.collapse(true)
      const start = range.getBoundingClientRect()
      const bounds = container === root ? actual : this.formulaRect(container, geometry)
      const fitPlaceholder = !outside && !element.childNodes.length && !this.isFencedPlaceholder(element)
      const style = getComputedStyle(element)
      const paddingTop = node === root ? (parseFloat(style.paddingTop) || 0) * zoom : 0
      const paddingBottom = node === root ? (parseFloat(style.paddingBottom) || 0) * zoom : 0
      const availableHeight = Math.max(0, bounds.height - paddingTop - paddingBottom)
      // Empty arguments reserve an inline-block box with no text descent.
      // Typing replaces that box and can change the structure's layout. Until then,
      // keep the glyph-sized caret inside the current placeholder, not at the
      // baseline the structure will have after insertion.
      const height = fitPlaceholder ? Math.min(rect.height, availableHeight) : rect.height
      const top = fitPlaceholder ? bounds.top + paddingTop + (availableHeight - height) / 2
        : actualBaseline + rect.top - baseline.getBoundingClientRect().top
      // Root positions need the browser's display-math centering, including its
      // edge spacing. Measure horizontal placement at the real block width;
      // retain the inline probe's baseline measurement for vertical placement.
      if(!outside && container === root && root.getAttribute("display") === "block") {
        clone.setAttribute("style", `${clone.getAttribute("style")};display:block math;box-sizing:border-box;width:${actual.width / zoom}px`)
        return new DOMRect(bounds.left + range.getBoundingClientRect().left - row.getBoundingClientRect().left, top, 0, height)
      }
      return new DOMRect(bounds.left + start.left - row.getBoundingClientRect().left, top, 0, height)
    }
    finally { probe.remove() }
  }

  private pointRect([node, offset]: Point, measureText = false, geometry?: FormulaGeometry): DOMRect {
    const measured = measureText ? this.structuralTextRect(node, offset, false, geometry) : null
    if(measured) return measured
    if(node instanceof Element) {
      const previous = node.childNodes[offset - 1]
      const next = node.childNodes[offset]
      const adjacent = previous instanceof Element && !Boolean(plainToken(previous)) ? previous
        : next instanceof Element && !Boolean(plainToken(next)) ? next : null
      if(adjacent) {
        const bounds = this.formulaRect(adjacent, geometry)
        // A row boundary after a script belongs to the base's baseline and
        // font size. A collapsed native Range can instead resolve into it.
        let baseline = adjacent
        while(["msub", "msup", "msubsup"].includes(baseline.localName) && baseline.firstElementChild) baseline = baseline.firstElementChild
        const vertical = this.formulaRect(baseline, geometry)
        const rtl = getComputedStyle(node).direction === "rtl"
        const end = adjacent === previous
        return new DOMRect(end !== rtl ? bounds.right : bounds.left, vertical.top, 0, vertical.height || 20)
      }
    }
    const range = document.createRange()
    range.setStart(node, offset)
    range.collapse(true)
    const rect = range.getBoundingClientRect()
    if(geometry && (rect.width || rect.height)) {
      // The client rect encloses the transformed caret segment. Its center is
      // invariant, and the length follows the stronger axis of the transform.
      const {matrix: {c, d}, toLocal} = geometry.box
      const height = Math.abs(c) > Math.abs(d) ? rect.width / Math.abs(c) : rect.height / Math.abs(d)
      if(height > 0) {
        const center = toLocal.transformPoint({x: rect.left + rect.width / 2, y: rect.top + rect.height / 2})
        return new DOMRect(center.x, center.y - height / 2, 0, height)
      }
    }
    else if(rect.height) return rect
    if(node instanceof Element) {
      const previous = node.childNodes[offset - 1]
      const next = node.childNodes[offset]
      const element = next instanceof Element ? next : previous instanceof Element ? previous : node
      const bounds = this.formulaRect(element, geometry)
      return new DOMRect(next || element === node ? bounds.left : bounds.right, bounds.top, 0, bounds.height || 20)
    }
    const bounds = this.formulaRect(node.parentElement!, geometry)
    return new DOMRect(offset ? bounds.right : bounds.left, bounds.top, 0, bounds.height)
  }

  private isFencedPlaceholder(element: Element): boolean {
    return element.matches("math mrow:has(> mo:first-child):has(> mo:last-child) > mrow:empty, math mrow:has(> mo:first-child):has(> mo:last-child) > mfrac > mrow:empty")
  }

  private markSelectedGlyphs(root: Element, range: Range, markers: Map<Element, string>) {
    if(hasPresentationState(root, "atomic-range-selected")) return
    const selection = this.siblingRange(range) ?? range
    if(selection.startContainer === selection.endContainer && selection.endOffset === selection.startOffset + 1) {
      const node = selection.startContainer.childNodes[selection.startOffset]
      if(node && isMath(node) && node.localName === "mfrac") markers.set(node, "math-glyph-selected")
    }
    for(const element of root.querySelectorAll("mo, msqrt, mroot")) {
      if(!isMath(element) || mathRoot(element) !== root) continue
      const contents = document.createRange()
      if(element.localName === "mo") {
        if(!plainToken(element) || !(element.firstChild instanceof Text) || element.childNodes.length !== 1) continue
        contents.selectNodeContents(element.firstChild)
      }
      else contents.selectNode(element)
      if(selection.compareBoundaryPoints(Range.START_TO_START, contents) > 0
        || selection.compareBoundaryPoints(Range.END_TO_END, contents) < 0) continue
      let ancestor = element.parentElement
      while(ancestor && !markers.has(ancestor)) ancestor = ancestor.parentElement
      if(ancestor && markers.get(ancestor) === "math-glyph-selected") continue
      // A stretchy operator has a MathML box but can lack native selection
      // paint because its stretched shape is drawn outside the text fragment.
      if(element.localName === "mo") {
        const length = element.firstChild!.textContent?.length ?? 0
        if(!length || element.getBoundingClientRect().height <= contents.getBoundingClientRect().height + 1) continue
      }
      markers.set(element, "math-glyph-selected")
    }
  }

  private refreshPlaceholders() {
    const roots = new Set(Array.from(document.body.querySelectorAll('math[display="block"]'))
      .filter(root => mathRoot(root) === root && emptyMath(root)))
    if(!roots.size && !this.placeholders.size) return
    this.placeholders.forEach((placeholder, root) => {
      if(roots.has(root)) return
      placeholder.remove()
      this.anchors.release(placeholder)
      clearPresentationState(root, "math-empty")
      this.placeholderResizeObserver?.unobserve(root)
      this.placeholders.delete(root)
    })
    let transformed = false
    roots.forEach(root => {
      let placeholder = this.placeholders.get(root)
      if(!placeholder) {
        setPresentationState(root, "math-empty")
        placeholder = document.createElement("div")
        placeholder.setAttribute("part", "math-placeholder")
        placeholder.setAttribute("aria-hidden", "true")
        placeholder.innerHTML = formulaIcon
        placeholder.querySelector("svg")!.setAttribute("part", "math-placeholder-icon")
        this.editor.addAppendix(placeholder)
        this.placeholders.set(root, placeholder)
        this.placeholderResizeObserver?.observe(root)
      }
      const selection = document.getSelection()
      const focused = this.editor.features.selection.captureSelectedElement === root
        || root.contains(selection?.anchorNode ?? null) && root.contains(selection?.focusNode ?? null)
      placeholder.hidden = focused || !root.isConnected
      if(placeholder.hidden) placeholder.style.setProperty("display", "none", "important")
      else placeholder.style.removeProperty("display")
      if(this.editor.features.transformation.boxTransformed(root)) {
        transformed = true
        this.anchors.release(placeholder)
        const rect = root.getBoundingClientRect()
        Object.assign(placeholder.style, {left: `${fixedClientX(rect.left)}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`})
      }
      else {
        for(const property of ["left", "top", "width", "height"]) placeholder.style.removeProperty(property)
        this.anchors.bind(placeholder, root)
      }
    })
    this.anchors.refresh()
    if(transformed && this.placeholderFrame === null) this.placeholderFrame = requestAnimationFrame(() => {
      this.placeholderFrame = null
      this.refreshPlaceholders()
    })
    else if(!transformed && this.placeholderFrame !== null) {
      cancelAnimationFrame(this.placeholderFrame)
      this.placeholderFrame = null
    }
  }

  refresh() {
    this.refreshPlaceholders()
    this.editor.features.selection.refreshMathBoundaryCaret()
    this.validateCommand()
    if(this.deadPowerInput && (!this.isComposingPower || !this.deadPowerTarget?.[0].isConnected)) this.cancelDeadPowerComposition()
    if(this.hovered && !mathRoot(this.hovered)) this.setHovered(null)
    const root = this.activeMath
    const selection = document.getSelection()
    let removed = false
    // Only discard a formula that was being edited. Transparent empty rows
    // and tokens are empty; fractions, radicals, spaces, and unknown content
    // retain their authored meaning even before their arguments are filled.
    for(const previous of this.marked) {
      if(previous === root || mathRoot(previous) !== previous || previous.getAttribute("display") === "block"
        || !selection?.rangeCount || previous.contains(selection.anchorNode) || previous.contains(selection.focusNode)
        || selection.getRangeAt(0).intersectsNode(previous) || !emptyMath(previous) || !this.canRemove(previous)) continue
      const parent = previous.parentNode!
      const index = indexOf(previous)
      const anchor = selection.anchorNode!, focus = selection.focusNode!
      const anchorOffset = selection.anchorOffset - (anchor === parent && selection.anchorOffset > index ? 1 : 0)
      const focusOffset = selection.focusOffset - (focus === parent && selection.focusOffset > index ? 1 : 0)
      previous.remove()
      selection.setBaseAndExtent(anchor, anchorOffset, focus, focusOffset)
      removed = true
    }
    if(removed) this.editor.features.selection.processSelection(undefined, {scrollIntoView: false})
    if(root ? this.editor.features.selection.captureSelectedElement !== (root.getAttribute("display") === "block"
      && (this.selectedMath !== root || this.editor.features.selection.captureSelectedElement === root) ? root : null)
      : Array.from(this.marked).some(element => hasPresentationState(element, "element-capture-selected"))) {
      this.editor.features.selection.processSelection(undefined, {scrollIntoView: false})
    }
    if(!root || root.getAttribute("display") === "block" && this.selectedMath === root && !this.editor.features.selection.isCaptureSelection) {
      this.clearPresentation(); this.dismissCommand(); this.input?.refresh(); return
    }
    const emptyBlock = root.getAttribute("display") === "block" && emptyMath(root)
    if(root !== this.observedRoot) {
      this.resizeObserver?.disconnect()
      this.resizeObserver?.observe(root)
      this.observedRoot = root
    }
    const markers = new Map<Element, string>([[root, "math-editing"]])
    this.stops(root).forEach(([node]) => {
      if(node !== root && isRow(node) && !node.childNodes.length) markers.set(node, "math-slot")
    })
    if(selection?.rangeCount && !selection.isCollapsed && !this.selectedMath) {
      this.markSelectedGlyphs(root, selection.getRangeAt(0), markers)
    }
    this.marked.forEach(element => {
      if(!markers.has(element)) {
        clearPresentationState(element, "math-slot")
        clearPresentationState(element, "math-editing")
        clearPresentationState(element, "math-structural-caret")
        clearPresentationState(element, "math-glyph-selected")
      }
    })
    batchPresentationStates(document, () => markers.forEach((marker, element) => setPresentationState(element, marker)))
    this.marked = new Set(markers.keys())
    if(!this.overlay) {
      this.overlay = document.createElement("div")
      this.overlay.className = "◆math-overlay"
      this.overlay.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483646"
      this.overlay.setAttribute("aria-hidden", "true")
      this.editor.addAppendix(this.overlay)
    }
    const geometry = this.formulaGeometry(root)
    const box = geometry?.box
    Object.assign(this.overlay.style, {
      left: box ? `${fixedClientX(box.toClient.e)}px` : "0px", top: box ? `${box.toClient.f}px` : "0px",
      transform: box?.styles.transform ?? "", transformOrigin: "0 0",
    })
    // Keep the caret connected so refreshing guides cannot restart its blink.
    Array.from(this.overlay.children).forEach(child => { if(child !== this.caret) child.remove() })
    const caretPoint: Point | null = this.deadPowerTarget ?? (selection?.isCollapsed && selection.focusNode ? [selection.focusNode, selection.focusOffset] : null)
    const caretNode = caretPoint?.[0]
    const caretOffset = caretPoint?.[1] ?? 0
    const caretElement = caretNode instanceof Element ? caretNode : caretNode?.parentElement
    const structuralCaret = Boolean(caretNode && caretElement
      && (emptyBlock || Boolean(isRow(caretElement)) || (geometry || caretElement.localName !== "mtext") && plainToken(caretElement))
      && !(caretNode === root && root.childNodes.length && root.getAttribute("display") !== "block"
        && (caretOffset === 0 || caretOffset === root.childNodes.length)))
    if(!structuralCaret) { this.caret?.remove(); this.caret = null }
    if(structuralCaret && !hasPresentationState(root, "math-structural-caret")) setPresentationState(root, "math-structural-caret")
    else if(!structuralCaret) clearPresentationState(root, "math-structural-caret")
    // Mirror the caret state instead of making every authored insertion
    // invalidate a document-wide :has() rule.
    if(structuralCaret && !hasPresentationState(document.body, "math-structural-caret")) setPresentationState(document.body, "math-structural-caret")
    else if(!structuralCaret && hasPresentationState(document.body, "math-structural-caret")) clearPresentationState(document.body, "math-structural-caret")
    const outerRows = new Set<Element>([root])
    let outer = root
    while(outer.children.length === 1 && outer.firstElementChild?.localName === "mrow") {
      outer = outer.firstElementChild
      outerRows.add(outer)
    }
    markers.forEach((marker, element) => {
      if(marker !== "math-slot" || outerRows.has(element) || emptyBlock) return
      const rect = this.formulaRect(element, geometry)
      const glyph = this.isFencedPlaceholder(element) ? this.structuralTextRect(element, 0, false, geometry) : null
      const style = getComputedStyle(element)
      const zoom = geometry ? 1 : this.zoom
      const paddingLeft = (parseFloat(style.paddingLeft) || 0) * zoom
      const paddingRight = (parseFloat(style.paddingRight) || 0) * zoom
      const guide = document.createElement("span")
      // Fenced slots reserve only ink ascent for delimiter layout, but their
      // visible guide and caret use the full character box. Other slots keep
      // their reserved bounds to stay clear of bars and neighboring arguments.
      guide.style.cssText = `position:absolute;box-sizing:border-box;border:1px dashed #94a3b8;left:${rect.left + paddingLeft}px;top:${glyph?.top ?? rect.top}px;width:${Math.max(0, rect.width - paddingLeft - paddingRight)}px;height:${glyph?.height ?? rect.height}px`
      if(element === this.hovered) guide.style.borderColor = "var(--sl-color-primary-400)"
      this.overlay!.append(guide)
    })
    if(selection?.isCollapsed && selection.focusNode) {
      const measure = structuralCaret && (emptyBlock || caretElement?.localName !== "mtext")
      const rect = this.pointRect(caretPoint ?? [selection.focusNode, selection.focusOffset], measure, geometry)
      if(box) {
        const top = box.toClient.transformPoint({x: rect.left, y: rect.top})
        const bottom = box.toClient.transformPoint({x: rect.left, y: rect.bottom})
        this.input?.refresh(new DOMRect(Math.min(top.x, bottom.x), Math.min(top.y, bottom.y), Math.abs(bottom.x - top.x), Math.abs(bottom.y - top.y)))
      }
      else this.input?.refresh(rect)
      if(structuralCaret) {
        const width = box ? 1 / Math.hypot(box.matrix.a, box.matrix.b) : 1
        const inset = !emptyBlock && caretNode instanceof Element && markers.get(caretNode) === "math-slot" && !outerRows.has(caretNode) ? width : 0
        const caret = this.caret ??= document.createElement("span")
        caret.setAttribute("part", "math-caret")
        caret.style.cssText = `position:absolute;background:currentColor;width:${width}px;left:${rect.left + inset}px;top:${rect.top}px;height:${rect.height}px;animation:var(--ww-ui-animation, blink 1s step-end 0s infinite)`
        if(caret.parentNode !== this.overlay) this.overlay.append(caret)
      }
    }
    else this.input?.refresh()
  }
}
