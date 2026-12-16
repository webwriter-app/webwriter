import {localizeControl, t} from "../site-language"
import {clearPresentationState, presentationStateElements, setPresentationState} from "../presentation-state.js"
import {EditorFeature, type DocumentListenerMap} from "."
import {$, atomicEditingContainer, clearEditorMarkerClasses, createAnchorPositioner, createStylesheet, isAppendixInteraction, isCaretAtBoundary, isContentfulWidget, isFormControlInteraction, isWidgetShadowInteraction, setPart} from "../utility"
import {boardBlockSelector, boardWidgetSelector, getDocumentRoot, isBoardRoot} from "../document-template"
import {boardBlockStyles, boardClass, boardColumns, boardColumnSelector, boardLayoutRole, boardStyles, boardWidgetStyles, createLayoutPrimitive, documentLayoutMode, isBoardCard, isBoardColumn, isBoardGroup} from "../document-layout"
import {flattenDocumentSections, retainsDocumentSection} from "../document-sections"
import {attributionSelector} from "../attribution.js"
import {isAuthoredMutation} from "../editor-artifacts"
import {setStructuralChildrenResolver} from "../structural-editing"
import type {StructuralAction, StructuralContext, StructuralEditing, StructuralPart, StructuralPermission, StructuralSelection} from "../structural-editing"
import type {WidgetActionState} from "../widget-options"
import {setStructuralPresentationResolver} from "../element-names"

/** Authored sections and articles own the board; editing controls stay in the appendix. */
export class BoardFeature extends EditorFeature {
  readonly readerPermission = "view" as const
  private controls: HTMLElement | null = null
  private stylesheet: CSSStyleSheet | null = null
  private layoutStylesheet: CSSStyleSheet | null = null
  private observer: MutationObserver | null = null
  private anchors = createAnchorPositioner()
  private measuredTransforms = false
  private frame: number | null = null
  private columnsCache: HTMLElement[] = []
  private groupsCache: HTMLElement[] = []
  private structureDirty = true
  private contentDirty = true
  private anchorsDirty = true
  private conversionStateCache: {exitReason: string | null, canvasCanConvert: boolean} | null = null
  private pressedHandle = false
  private drag: {source: HTMLElement, parent: HTMLElement, role: NonNullable<ReturnType<typeof boardLayoutRole>>, token: string} | null = null
  private dropIndicator: HTMLElement | null = null
  private readonly dragType = "application/x-webwriter-board"
  private transformOverlays = new Map<HTMLElement, HTMLElement>()
  private locked = false
  private permissionSignature = ""
  private placements: Array<{button: HTMLButtonElement, target: HTMLElement, position: "add-card" | "add-column"}> = []
  private actionPermissions = new WeakMap<HTMLButtonElement, StructuralPermission>()
  private hoveredBoard: HTMLElement | null = null
  private structuralControlsRoot: HTMLElement | null = null

  /** Live package-owned structure. Old boards remain editable before upgrade
   * or when opened against a package pin without this capability. */
  private structure(host: Element | null): StructuralEditing | null {
    if(!host || !host.localName.includes("-") || !this.editor.schema.get(host).structuralEditing || !("structuralEditing" in host)
      || !host.isConnected || atomicEditingContainer(host.parentElement, this.editor.schema)) return null
    try {
      const value = host.structuralEditing as StructuralEditing | undefined
      if(value && typeof value.actions === "function" && typeof value.scope === "function" && typeof value.part === "function") return value
    }
    catch { /* Detached or incompletely upgraded widget. */ }
    return null
  }

  structuralHostAt(node: Node | null): HTMLElement | null {
    if(!this.editor.schema.hasStructuralEditing) return null
    for(let element = node instanceof Element ? node : node?.parentElement; element && element !== document.body; element = element.parentElement) {
      if(element instanceof HTMLElement && this.structure(element)) return element
    }
    return null
  }

  private structuralContext(host: HTMLElement, target: Node | null): StructuralContext {
    const selection = document.getSelection()
    const candidate = selection?.rangeCount ? selection.getRangeAt(0) : null
    const range = candidate && host.contains(candidate.startContainer) && host.contains(candidate.endContainer)
      ? candidate.cloneRange() : null
    return {
      target: host.contains(target) ? target : host, range,
      atBoundary: (scope, direction) => Boolean(selection?.isCollapsed && host.contains(scope)
        && scope.contains(selection.anchorNode) && isCaretAtBoundary(scope, direction === "backward" ? "start" : "end")),
      canEditRange: range => host.contains(range.startContainer) && host.contains(range.endContainer)
        && this.editor.allowsSelection("edit") && !atomicEditingContainer(range.startContainer, this.editor.schema)
        && !atomicEditingContainer(range.endContainer, this.editor.schema),
      allows: (permission, target) => host.contains(target) && this.editor.allows(permission, target),
    }
  }

  structuralPart(node: Node | null): StructuralPart | null {
    const host = this.structuralHostAt(node)
    if(!host) return null
    const part = this.structure(host)?.part(node)
    return part?.element instanceof HTMLElement && part.element === node && host.contains(part.element) ? part : null
  }

  private structuralActions(host: HTMLElement, target: Node | null) {
    const context = this.structuralContext(host, target)
    return (this.structure(host)?.actions(context) ?? []).filter(action => action.target instanceof HTMLElement
      && context.allows(action.permission, action.target))
  }

  private runStructuralAction(host: HTMLElement, id: string, contextTarget: Node | null, expectedTarget?: HTMLElement) {
    if(this.editor.isEditingLocked || !this.structure(host)) return false
    const actions = this.structuralActions(host, contextTarget).filter(action => action.id === id)
    // An id may be repeated for different parts in the same widget.
    const action = actions.find(action => action.target === (expectedTarget ?? contextTarget))
      ?? (!expectedTarget ? actions.find(action => action.target.contains(contextTarget)) ?? actions[0] : undefined)
    if(!action) return false
    return this.edit(() => action.run(), host)
  }

  structuralToolboxActions(widget: Element): WidgetActionState[] {
    if(!(widget instanceof HTMLElement) || !this.structure(widget)) return []
    const target = this.editor.features.selection.captureSelectedElement ?? $.selectedElement ?? document.getSelection()?.anchorNode ?? null
    return this.structuralActions(widget, target).filter(action => action.placement === "controls" || action.placement === "toolbar")
      .map(action => ({name: "structural-action:" + action.id, label: t(action.label), icon: action.icon, disabled: this.editor.isEditingLocked}))
  }

  runStructuralToolboxAction(widget: Element, name: string) {
    if(!(widget instanceof HTMLElement) || !name.startsWith("structural-action:")) return false
    const target = this.editor.features.selection.captureSelectedElement ?? $.selectedElement ?? document.getSelection()?.anchorNode ?? null
    return this.runStructuralAction(widget, name.slice("structural-action:".length), target)
  }

  private structuralInput(event: KeyboardEvent | InputEvent, host: HTMLElement) {
    const target = $.selectedElement ?? document.getSelection()?.anchorNode ?? null
    const action = this.structure(host)?.inputAction?.(event, this.structuralContext(host, target))
    if(action) {
      if(action !== "block") {
        if(event instanceof KeyboardEvent ? event.key === "Enter" : event.inputType === "insertParagraph") {
          this.editor.features.mark.finishAutomaticLinkBeforeBreak()
        }
        this.runStructuralAction(host, action, target)
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      return true
    }
    if(event instanceof InputEvent && event.inputType.startsWith("delete")) {
      event.preventDefault()
      event.stopImmediatePropagation()
      this.editor.features.manipulation.deleteInput(event)
      return true
    }
    return false
  }

  private partRole(node: Node | null) {
    const part = this.structuralPart(node)
    return part ? part.resize === "inline" ? "column" : part.resize === "block" ? "card" : "group" : boardLayoutRole(node)
  }

  boardAt(node: Node | null) {
    const host = this.structuralHostAt(node)
    if(host) return host
    const root = (node instanceof Element ? node : node?.parentElement)?.closest(".ww-board")
    if(!(root instanceof HTMLElement) || !root.isConnected || !isBoardRoot(root)) return null
    if(root !== document.body && (!isContentfulWidget(root, this.editor.schema) || atomicEditingContainer(root.parentElement, this.editor.schema))) return null
    return root
  }

  private get root() {
    return this.boardAt(document.getSelection()?.anchorNode ?? null) ?? getDocumentRoot() as HTMLElement
  }
  get active() { return Boolean(this.structure(this.root) || isBoardRoot(this.root)) }
  get isEmpty() { return this.active && !this.columns().length && !this.groups().length }
  groups() { return Array.from(this.root.children).filter(isBoardGroup) }
  columns() { return boardColumns(this.root) }
  cards(column: HTMLElement) { return Array.from(column.children).filter(isBoardCard) }

  containingCard(node: Node | null): HTMLElement | null {
    while(node && node !== document.body) { if(this.partRole(node) === "card") return node as HTMLElement; node = node.parentNode }
    return null
  }
  containingColumn(node: Node | null): HTMLElement | null {
    while(node && node !== document.body) { if(this.partRole(node) === "column") return node as HTMLElement; node = node.parentNode }
    return null
  }
  get activeFrame() {
    if(!this.active) return null
    const selection = this.editor.features.selection
    const node = selection.captureSelectedElement ?? selection.selectedSectionElement ?? $.selectedElement ?? document.getSelection()?.anchorNode ?? null
    return this.containingCard(node) ?? this.containingColumn(node)
  }
  editingScope(node: Node | null): HTMLElement | null {
    const host = this.structuralHostAt(node)
    if(host) {
      const scope = this.structure(host)?.scope(node)
      return scope instanceof HTMLElement && host.contains(scope) ? scope : null
    }
    const card = this.containingCard(node)
    if(card) return card
    const column = this.containingColumn(node)
    let element = node instanceof Element ? node : node?.parentElement
    while(element && element.parentElement !== column) element = element.parentElement
    if(column && element instanceof HTMLElement && element.matches("h2:not([is])")) return element
    element = node instanceof Element ? node : node?.parentElement
    while(element && !isBoardGroup(element.parentElement)) element = element.parentElement
    return element instanceof HTMLElement && element.matches("h2:not([is])") ? element : null
  }
  allowsSelection(range = document.getSelection()?.rangeCount ? $.range : null) {
    const element = range?.startContainer ?? null
    const host = this.structuralHostAt(element)
    if(!host && !this.active) return true
    if(!range || !document.body.contains(range.startContainer) || !document.body.contains(range.endContainer)) return false
    const selected = range.startContainer === range.endContainer && range.endOffset === range.startOffset + 1
      ? range.startContainer.childNodes[range.startOffset] : null
    if(this.structuralPart(selected) || isBoardGroup(selected) || isBoardColumn(selected) || isBoardCard(selected)
      || selected && this.editingScope(selected) === selected) return true
    const start = this.editingScope(range.startContainer)
    return Boolean(start && start === this.editingScope(range.endContainer))
  }
  constrainSelection() {
    if(!this.active || this.allowsSelection()) return
    // The breadcrumb selects the root to expose document options and layouts.
    if($.selectedElement === document.body || $.selectedElement === this.root) return
    const selection = document.getSelection(), scope = this.editingScope(selection?.anchorNode ?? null)
    if(scope && selection?.focusNode) {
      // Native paragraph selection can include the trailing break and end
      // inside the next heading or card. Keep the range within its origin.
      selection.extend(scope, $.isBackwards ? 0 : scope.childNodes.length)
    }
    else {
      const layout = this.structure(this.root)
      const first = layout ? Array.from(this.root.querySelectorAll<HTMLElement>("*")).find(element => layout.scope(element) === element) : this.columns()[0]?.firstElementChild
      if(first) $.move(first)
      else if(selection?.rangeCount) selection.removeAllRanges()
    }
  }
  /** Do not let text deletion join adjacent cards or erase a column heading. */
  atBoundary(direction: "backward" | "forward") {
    if(!this.active || !$.isEmpty) return false
    const scope = this.editingScope($.anchor)
    return Boolean(scope && isCaretAtBoundary(scope, direction === "backward" ? "start" : "end"))
  }

  private createColumn() {
    const column = createLayoutPrimitive(document, "column")
    column.append(document.createElement("h2"))
    return column
  }
  private createCard(nodes: Node[] = [document.createElement("p")]) {
    const card = createLayoutPrimitive(document, "card")
    card.append(...nodes)
    this.ensureCardContent(card)
    return card
  }
  private ensureCardContent(card: HTMLElement) {
    if(Array.from(card.childNodes).some(node => node instanceof Element || node.nodeType === Node.TEXT_NODE && node.textContent?.trim())) return null
    const paragraph = document.createElement("p"); card.append(paragraph)
    return paragraph
  }
  private ensureStyles() {
    if(!Array.from(document.head.querySelectorAll("style")).some(style => style.textContent === boardStyles)) {
      const style = document.createElement("style"); style.textContent = boardStyles; document.head.append(style)
    }
  }
  ensureContent() {
    if(!this.active || this.structure(this.root)) return null
    for(const card of this.columns().flatMap(column => this.cards(column))) {
      const paragraph = this.ensureCardContent(card), selection = document.getSelection()
      if(paragraph && selection?.isCollapsed && selection.anchorNode === card) $.move(paragraph)
    }
    return null
  }
  conversionReason() {
    return getDocumentRoot() !== document.body ? "A custom document template owns this document's layout." : null
  }
  private plainWrapper(element: Element, name: string) {
    return Array.from(element.attributes).every(attribute => attribute.name === "class")
      && Array.from(element.classList).every(value => value === name || value.startsWith("◆"))
  }
  /** The content that remains when the board layout is removed. */
  documentContent() {
    const content = (node: Node): Node[] => (isBoardGroup(node) || isBoardColumn(node) || isBoardCard(node)) && !retainsDocumentSection(node)
      ? Array.from(node.childNodes).flatMap(content) : [node]
    return Array.from(document.body.childNodes).flatMap(content)
  }
  private releaseRetainedWrapper(element: HTMLElement, layoutClass: string) {
    if(!retainsDocumentSection(element)) return
    element.classList.remove(layoutClass)
    if(!element.classList.length) element.removeAttribute("class")
  }
  exitConversionReason() {
    return this.conversionState().exitReason
  }
  canConvertToCanvas() { return this.conversionState().canvasCanConvert }
  private conversionState() {
    this.noteMutations(this.observer?.takeRecords() ?? [])
    if(this.observer && this.conversionStateCache) return this.conversionStateCache
    const content = this.documentContent()
    const exitReason = content.some(node => node instanceof Element
      && Number(node.matches(attributionSelector)) + node.querySelectorAll(attributionSelector).length > 1)
      ? "Remove overlapping board attributions before changing layouts." : null
    return this.conversionStateCache = {exitReason, canvasCanConvert: this.editor.features.canvas.canConvertContent(content)}
  }
  convert(mode: "board" | "document", captureUndo = true) {
    if(this.editor.isEditingLocked || !this.editor.allows("edit", document.body)
      || mode === "board" && (documentLayoutMode() !== "document" || this.conversionReason())
      || mode === "document" && (documentLayoutMode() !== "board" || this.exitConversionReason())) return false
    const end = captureUndo ? this.editor.doc.beginUndoGroup() : () => {}
    try {
      if(mode === "board") {
        const content = Array.from(document.body.childNodes).filter(node => !(node instanceof Element && node.matches("style,script,link,meta,template")))
        this.ensureStyles()
        const column = this.createColumn()
        document.body.insertBefore(column, content[0] ?? null)
        column.append(this.createCard(content.length ? content : undefined))
        document.body.classList.add(boardClass)
        $.move(column.firstElementChild!)
      }
      else {
        const groups = this.groups()
        for(const column of this.columns()) {
          // Empty headings added by the layout have no authored attributes/content.
          for(const heading of column.querySelectorAll(":scope > h2")) {
            if(this.emptyHeading(heading)) heading.remove()
          }
          for(const card of this.cards(column)) this.releaseRetainedWrapper(card, "ww-board-card")
          this.releaseRetainedWrapper(column, "ww-board-column")
        }
        for(const group of groups) {
          for(const heading of group.querySelectorAll(":scope > h2")) {
            if(this.emptyHeading(heading)) heading.remove()
          }
          this.releaseRetainedWrapper(group, "ww-board-group")
        }
        document.body.classList.remove(boardClass)
        if(!document.body.classList.length) document.body.removeAttribute("class")
        flattenDocumentSections(document.body)
      }
    }
    finally { end() }
    this.refresh(); this.editor.postSelectionPath()
    return true
  }
  private edit(run: () => HTMLElement | StructuralSelection | null, root = this.root) {
    if(this.boardAt(root) !== root || this.editor.isEditingLocked) return false
    const end = this.editor.doc.beginUndoGroup()
    let result: ReturnType<typeof run>
    try { result = run() }
    finally { end() }
    const target = result instanceof HTMLElement ? result : result?.element
    if(!(target instanceof HTMLElement) || !target.isConnected || !root.contains(target)) return false
    const emptyBoard = target === root && !this.editingScope(target)
    const offset = result instanceof HTMLElement ? undefined : result?.offset
    if(!emptyBoard) {
      if(root !== document.body) document.body.focus({preventScroll: true})
      $.move(target, offset)
      this.editor.features.selection.processSelection()
      target.scrollIntoView?.({block: "nearest", inline: "nearest"})
    }
    this.refresh(); this.editor.postSelectionPath()
    if(emptyBoard) {
      this.controls?.querySelector<HTMLButtonElement>("[part~=board-add-column]")?.focus({preventScroll: true})
      document.getSelection()?.removeAllRanges()
    }
    return true
  }
  addColumn(root = this.root) {
    if(this.structure(root)) return this.runStructuralAction(root, "add-column", root)
    if(!this.editor.allows("insert", root)) return false
    return this.edit(() => {
      const column = this.createColumn(); root.append(column)
      return column.firstElementChild as HTMLElement
    }, root)
  }
  private selectedColumn() {
    return this.containingColumn(this.editor.features.selection.captureSelectedElement ?? $.selectedElement ?? document.getSelection()?.anchorNode ?? null)
  }
  private neighboringGroup(column: HTMLElement, direction: "left" | "right") {
    if(!isBoardColumn(column)) return null
    const owner = isBoardGroup(column.parentElement) ? column.parentElement : column
    const neighbor = direction === "left" ? owner.previousElementSibling : owner.nextElementSibling
    return isBoardGroup(neighbor) ? neighbor : null
  }
  groupingState(node: Node | null) {
    if(this.structuralHostAt(node)) return undefined
    const column = this.active ? this.containingColumn(node) : null
    if(!column) return undefined
    const allowed = !this.editor.isEditingLocked && this.editor.allows("move", column)
    const left = this.neighboringGroup(column, "left"), right = this.neighboringGroup(column, "right")
    return {grouped: isBoardGroup(column.parentElement),
      canCreate: allowed && this.editor.allows("insert", this.root),
      canUngroup: allowed && this.editor.allows("insert", this.root),
      canJoinLeft: Boolean(allowed && left && this.editor.allows("insert", left)),
      canJoinRight: Boolean(allowed && right && this.editor.allows("insert", right))}
  }
  private emptyHeading(heading: Element) {
    return heading.matches("h2:not([is])") && this.plainWrapper(heading as HTMLElement, "")
      && Array.from(heading.childNodes).every(node => node instanceof Text && !node.data.trim()
        || node instanceof HTMLBRElement && this.plainWrapper(node, ""))
  }
  private removeEmptyGroup(group: HTMLElement | null) {
    if(!isBoardGroup(group) || !this.plainWrapper(group, "ww-board-group") || !this.editor.allows("delete", group)) return
    if(Array.from(group.childNodes).every(node => node instanceof Text && !node.data.trim() || node instanceof Element && this.emptyHeading(node))) group.remove()
  }
  setGrouping(mode: "none" | "new" | "left" | "right", column = this.selectedColumn()) {
    const host = this.structuralHostAt(column)
    if(host) return this.runStructuralAction(host, "group-" + mode, column)
    if(!column || !isBoardColumn(column) || !["none", "new", "left", "right"].includes(mode)) return false
    const state = this.groupingState(column)!
    if(mode === "new" && !state.canCreate || mode === "none" && (!state.grouped || !state.canUngroup)
      || mode === "left" && !state.canJoinLeft || mode === "right" && !state.canJoinRight) return false
    return this.edit(() => {
      const parent = column.parentElement!, owner = isBoardGroup(parent) ? parent : column
      if(mode === "new") {
        const group = createLayoutPrimitive(document, "group"), heading = document.createElement("h2")
        group.append(heading)
        owner.after(group); this.moveItem(group, column, null); this.removeEmptyGroup(parent)
        return heading
      }
      if(mode === "none") this.moveItem(this.root, column, parent.nextSibling)
      else {
        const group = this.neighboringGroup(column, mode)!
        this.moveItem(group, column, mode === "right" ? Array.from(group.children).find(isBoardColumn) ?? null : null)
      }
      this.removeEmptyGroup(parent)
      return column.firstElementChild as HTMLElement ?? column
    })
  }
  addCard(column = this.containingColumn(document.getSelection()?.anchorNode ?? null) ?? this.columns()[0]) {
    const root = this.boardAt(column)
    if(root && this.structure(root)) return this.runStructuralAction(root, "add-card", column, column)
    if(!root || !isBoardColumn(column) || !this.editor.allows("insert", column)) return false
    return this.edit(() => { const card = this.createCard(); column.append(card); return card.firstElementChild as HTMLElement }, root)
  }
  splitAtSelection(intoColumn = false) {
    const selection = document.getSelection()
    const host = this.structuralHostAt(selection?.anchorNode ?? null)
    if(host) return this.runStructuralAction(host, intoColumn ? "split-column" : "split-card", selection?.anchorNode ?? null)
    if(!this.active || this.editor.isEditingLocked || !selection?.rangeCount || !this.allowsSelection()
      || !this.editor.allowsSelection("edit")) return false
    const range = selection.getRangeAt(0).cloneRange(), scope = this.editingScope(range.startContainer)
    const column = this.containingColumn(scope)
    if(!scope || !column || !scope.contains(range.endContainer) || !this.editor.allows("insert", intoColumn ? column.parentElement : column)
      || atomicEditingContainer(range.startContainer, this.editor.schema) || atomicEditingContainer(range.endContainer, this.editor.schema)) return false
    return this.edit(() => {
      range.deleteContents()
      range.setEnd(scope, scope.childNodes.length)
      const trailing = range.extractContents()
      clearEditorMarkerClasses(trailing)
      const nextColumn = intoColumn ? this.createColumn() : column
      let target: HTMLElement
      if(scope === this.containingCard(scope)) {
        this.ensureCardContent(scope)
        const nextCard = this.createCard(trailing.childNodes.length ? Array.from(trailing.childNodes) : undefined)
        if(intoColumn) {
          nextColumn.append(nextCard, ...Array.from(column.childNodes).slice(Array.from(column.childNodes).indexOf(scope) + 1))
        }
        else scope.after(nextCard)
        target = nextCard.firstElementChild as HTMLElement ?? nextCard
      }
      else if(intoColumn) {
        const heading = nextColumn.firstElementChild as HTMLElement
        heading.append(trailing)
        nextColumn.append(...Array.from(column.childNodes).slice(Array.from(column.childNodes).indexOf(scope) + 1))
        target = heading
      }
      else {
        const paragraph = document.createElement("p"); paragraph.append(trailing)
        const nextCard = this.createCard([paragraph]); scope.after(nextCard); target = paragraph
      }
      if(intoColumn) column.after(nextColumn)
      return target
    })
  }
  joinBackward(acrossColumns = false) {
    const selection = document.getSelection()
    const host = this.structuralHostAt(selection?.anchorNode ?? null)
    if(host) return this.runStructuralAction(host, acrossColumns ? "join-column" : "join-card", selection?.anchorNode ?? null)
    if(!this.active || this.editor.isEditingLocked || !selection?.rangeCount || !selection.isCollapsed || !this.allowsSelection()
      || atomicEditingContainer(selection.anchorNode, this.editor.schema)) return false
    const source = acrossColumns ? this.containingColumn(selection.anchorNode) : this.containingCard(selection.anchorNode)
    // Removing a wrapper with authored metadata would discard document content.
    if(!source || !this.editor.allows("delete", source) || !this.plainWrapper(source, acrossColumns ? "ww-board-column" : "ww-board-card")) return false
    const peers = acrossColumns ? this.columns() : this.cards(source.parentElement!)
    const previous = peers[peers.indexOf(source) - 1]
    if(!previous) return false
    const scope = this.editingScope(selection.anchorNode)!, offset = previous.childNodes.length, end = this.editor.doc.beginUndoGroup()
    try {
      const parent = source.parentElement
      const heading = acrossColumns ? source.querySelector(":scope > h2:not([is])") : null
      const content = Array.from(source.childNodes).filter(node => node !== heading || !this.emptyHeading(heading))
      previous.append(...content.map(node => node === heading ? this.createCard([node]) : node))
      source.remove()
      if(acrossColumns) this.removeEmptyGroup(parent)
      if(acrossColumns) $.move(scope.isConnected ? scope : previous.firstElementChild ?? previous)
      else $.move(previous, offset)
      this.editor.features.selection.processSelection()
    }
    finally { end() }
    previous.scrollIntoView?.({block: "nearest", inline: "nearest"})
    this.refresh(); this.editor.postSelectionPath()
    return true
  }
  removeColumn(column: HTMLElement) {
    const host = this.structuralHostAt(column)
    if(host) return this.runStructuralAction(host, "remove-part", column, column)
    if(!isBoardColumn(column) || !this.editor.allows("delete", column)) return false
    return this.edit(() => { const parent = column.parentElement; column.remove(); this.removeEmptyGroup(parent); return this.columns()[0]?.firstElementChild as HTMLElement ?? this.columns()[0] ?? this.root })
  }
  private removeGroup(group: HTMLElement) {
    const host = this.structuralHostAt(group)
    if(host) return this.runStructuralAction(host, "remove-part", group, group)
    if(!isBoardGroup(group) || !this.editor.allows("delete", group)) return false
    return this.edit(() => {
      group.remove()
      const next = this.columns()[0] ?? this.groups()[0]
      return next?.querySelector<HTMLElement>(":scope > h2:not([is])") ?? next ?? this.root
    })
  }
  removeCard(card: HTMLElement) {
    const host = this.structuralHostAt(card)
    if(host) return this.runStructuralAction(host, "remove-part", card, card)
    if(!isBoardCard(card) || !this.root.contains(card) || !this.editor.allows("delete", card)) return false
    const column = card.parentElement!
    return this.edit(() => { card.remove(); return column.firstElementChild as HTMLElement ?? column })
  }
  private moveItem(parent: HTMLElement & {moveBefore?: (node: Node, before: Node | null) => void}, source: HTMLElement, before: Node | null) {
    if(parent.moveBefore) parent.moveBefore(source, before)
    else parent.insertBefore(source, before)
  }
  moveCard(card: HTMLElement, direction: "up" | "down" | "left" | "right") {
    const host = this.structuralHostAt(card)
    if(host) return this.runStructuralAction(host, "move-" + direction, card, card)
    if(!isBoardCard(card) || !this.root.contains(card) || !this.editor.allows("move", card)
      || !["up", "down", "left", "right"].includes(direction)) return false
    const column = card.parentElement!, cards = this.cards(column), columns = this.columns()
    const neighbor = direction === "up" || direction === "down"
      ? cards[cards.indexOf(card) + (direction === "up" ? -1 : 1)]
      : columns[columns.indexOf(column) + (direction === "left" ? -1 : 1)]
    if(!neighbor) return false
    return this.edit(() => {
      if(direction === "up" || direction === "down") this.moveItem(column, card, direction === "up" ? neighbor : neighbor.nextSibling)
      else this.moveItem(neighbor, card, null)
      return card.firstElementChild as HTMLElement ?? card
    })
  }
  private validDrag() {
    const drag = this.drag
    return Boolean(drag && this.active && !this.editor.isEditingLocked && drag.source.isConnected
      && drag.source.parentElement === drag.parent && this.partRole(drag.source) === drag.role && this.editor.allows("move", drag.source))
  }
  private startDrag(event: DragEvent, source: HTMLElement) {
    event.stopPropagation()
    const role = this.partRole(source)
    if(!this.isEnabled || !this.boardAt(source) || this.editor.isEditingLocked || !event.dataTransfer || event.defaultPrevented
      || !role || !this.editor.allows("move", source)) {
      this.endDrag(); event.preventDefault(); return
    }
    this.editor.features.selection.withoutSelectionScroll(() => this.editor.features.selection.selectElement(source))
    this.endDrag()
    this.drag = {source, parent: source.parentElement!, role, token: crypto.randomUUID()}
    try {
      event.dataTransfer.setData(this.dragType, this.drag.token)
      event.dataTransfer.effectAllowed = "move"
      event.dataTransfer.setDragImage?.(source, 12, 12)
      setPresentationState(source, "board-dragging")
    }
    catch { this.endDrag(); event.preventDefault() }
  }
  private endDrag() {
    if(this.drag) clearPresentationState(this.drag.source, "board-dragging")
    for(const source of presentationStateElements(document.body, "board-dragging")) clearPresentationState(source, "board-dragging")
    this.drag = null
    this.pressedHandle = false
    if(this.dropIndicator) this.dropIndicator.hidden = true
    this.schedule()
  }
  /** Resolve insertion against the current DOM, including empty groups and columns. */
  private dragDestination(event: DragEvent) {
    if(!this.validDrag()) return null
    const {source, role} = this.drag!
    const host = this.structuralHostAt(source)
    if(host) {
      const destination = this.structure(host)?.drop?.(source, {x: event.clientX, y: event.clientY}, this.structuralContext(host, source))
      if(!destination || !host.contains(destination.parent) || !this.editor.allows("insert", destination.parent)
        || destination.before && destination.before.parentNode !== destination.parent) return null
      return {parent: destination.parent, before: destination.before, ...destination.indicator, run: destination.run}
    }
    if(role === "column" || role === "group") {
      const group = role === "column" ? this.groups().find(group => {
        const rect = group.getBoundingClientRect()
        return event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom
      }) : null
      const parent = group ?? this.root
      if(!this.editor.allows("insert", parent)) return null
      const items = Array.from(parent.children).filter((node): node is HTMLElement => isBoardColumn(node) || isBoardGroup(node))
      const peers = items.filter(item => item !== source)
      const before = peers.find(peer => {
        const rect = peer.getBoundingClientRect()
        return event.clientX < rect.left + rect.width / 2
      }) ?? null
      if(role === "group" && before === (items[items.indexOf(source) + 1] ?? null)) return null
      const last = peers.at(-1)
      const edge = (before ?? last ?? parent).getBoundingClientRect()
      // Keep any trailing non-Board nodes after the last Board item.
      const reference = before ?? (role === "group" ? last?.nextSibling ?? null : null)
      return {parent, before: reference, left: before ? edge.left - 8 : last ? edge.right + 8 : edge.left + 16, top: edge.top, width: 3, height: Math.max(edge.height, 80)}
    }
    const column = this.columns().find(column => {
      const rect = column.getBoundingClientRect()
      return event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= Math.max(rect.bottom, window.innerHeight)
    })
    if(!column || !this.editor.allows("insert", column)) return null
    const cards = this.cards(column).filter(card => card !== source)
    const before = cards.find(card => event.clientY < card.getBoundingClientRect().top + card.getBoundingClientRect().height / 2) ?? null
    const rect = column.getBoundingClientRect()
    const last = cards.at(-1) ?? Array.from(column.children).find(element => element.matches("h2:not([is])"))
    const top = before ? before.getBoundingClientRect().top - 6 : last ? last.getBoundingClientRect().bottom + 6 : rect.top + 16
    return {parent: column, before, left: rect.left + 16, top, width: Math.max(rect.width - 32, 0), height: 3}
  }
  private dragOver(event: DragEvent) {
    if(!event.dataTransfer?.types.includes(this.dragType)) return
    event.preventDefault(); event.stopImmediatePropagation()
    const destination = this.dragDestination(event)
    event.dataTransfer.dropEffect = destination ? "move" : "none"
    if(!this.dropIndicator) return
    this.dropIndicator.hidden = !destination
    if(destination) Object.assign(this.dropIndicator.style, {
      left: `${destination.left}px`, top: `${destination.top}px`, width: `${destination.width}px`, height: `${destination.height}px`,
    })
    if(this.drag && !this.validDrag()) this.endDrag()
  }
  private drop(event: DragEvent) {
    if(!event.dataTransfer?.types.includes(this.dragType)) return
    event.preventDefault(); event.stopImmediatePropagation()
    try {
      const destination = this.dragDestination(event), source = this.drag?.source
      if(!destination || !source || this.drag!.token !== event.dataTransfer.getData(this.dragType)) return
      if(source.parentElement === destination.parent && (source.nextElementSibling === destination.before || !destination.before && source === destination.parent.lastElementChild)) return
      const end = this.editor.doc.beginUndoGroup()
      try {
        const previousParent = source.parentElement
        if("run" in destination && destination.run) {
          if(!destination.run()) return
        }
        else {
          this.moveItem(destination.parent, source, destination.before)
          if(isBoardColumn(source)) this.removeEmptyGroup(previousParent)
        }
        this.editor.features.selection.withoutSelectionScroll(() => this.editor.features.selection.selectElement(source))
      }
      finally { end() }
    }
    finally { this.endDrag() }
  }
  private enterHeading() {
    const scope = this.editingScope(document.getSelection()?.anchorNode ?? null)
    this.editor.features.mark.finishAutomaticLinkBeforeBreak()
    if(scope && isBoardGroup(scope.parentElement)) {
      const column = Array.from(scope.parentElement.children).find(isBoardColumn)
      if(column) $.move(column.firstElementChild ?? column)
    }
    else this.addCard()
  }
  actions = {
    setBoardGrouping: ({mode}: {type: "setBoardGrouping", mode: "none" | "new" | "left" | "right"}) => this.setGrouping(mode),
    addBoardColumn: ({}: {type: "addBoardColumn"}) => this.addColumn(),
    addBoardCard: ({}: {type: "addBoardCard"}) => this.addCard(),
    removeBoardColumn: ({}: {type: "removeBoardColumn"}) => {
      const column = this.containingColumn(document.getSelection()?.anchorNode ?? null)
      return column ? this.removeColumn(column) : false
    },
    removeBoardCard: ({}: {type: "removeBoardCard"}) => {
      const card = this.containingCard(document.getSelection()?.anchorNode ?? null)
      return card ? this.removeCard(card) : false
    },
    moveBoardCard: ({direction}: {type: "moveBoardCard", direction: "up" | "down" | "left" | "right"}) => {
      const card = this.containingCard(document.getSelection()?.anchorNode ?? null)
      return card ? this.moveCard(card, direction) : false
    },
  }
  private hover(target: EventTarget | null) {
    const board = target instanceof Node ? this.boardAt(target) : null
    if(board === this.hoveredBoard) return
    this.hoveredBoard = board
    this.schedule()
  }

  captureListeners: DocumentListenerMap = {
    pointerover: event => { if(!isAppendixInteraction(event)) this.hover(event.target) },
    pointerout: event => { if(event.relatedTarget !== document.body) this.hover(event.relatedTarget) },
    pointerdown: event => {
      const target = event.target
      if(event.button !== 0 || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || this.editor.isEditingLocked || !(target instanceof HTMLElement) || !(this.structuralPart(target)?.selectOnBackground || isBoardColumn(target) || isBoardGroup(target))
        || !this.editor.allows("select", target)) return
      event.preventDefault(); event.stopImmediatePropagation()
      this.editor.features.selection.withoutSelectionScroll(() => this.editor.features.selection.selectElement(target))
    },
    scroll: () => { if(this.dropIndicator) this.dropIndicator.hidden = true; if(this.measuredTransforms) this.schedule() },
    dragover: event => this.dragOver(event),
    drop: event => this.drop(event),
    dragend: event => { if(event.dataTransfer?.types.includes(this.dragType)) this.endDrag() },
    pointerup: () => { this.pressedHandle = false; this.schedule() },
    pointercancel: () => { this.pressedHandle = false; this.schedule() },
    dragleave: event => { if(!event.relatedTarget && this.dropIndicator) this.dropIndicator.hidden = true },
    keydown: event => {
      if(!this.active || event.defaultPrevented || event.isComposing || isAppendixInteraction(event) || isWidgetShadowInteraction(event, this.editor.schema) || isFormControlInteraction(event)) return
      const host = this.structuralHostAt(document.getSelection()?.anchorNode ?? null)
      if(host) { this.structuralInput(event, host); return }
      if(event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.altKey) {
        event.preventDefault(); event.stopImmediatePropagation(); this.splitAtSelection(event.shiftKey)
      }
      else if(event.key === "Backspace" && (event.metaKey || event.ctrlKey) && !event.altKey
        && (event.shiftKey || this.atBoundary("backward")) && this.joinBackward(event.shiftKey)) {
        event.preventDefault(); event.stopImmediatePropagation()
      }
      else if(event.key === "Enter" && this.editingScope(document.getSelection()?.anchorNode ?? null)?.matches("h2")) {
        event.preventDefault(); event.stopImmediatePropagation(); this.enterHeading()
      }
    },
    beforeinput: event => {
      if(!this.active || event.defaultPrevented || isAppendixInteraction(event) || isWidgetShadowInteraction(event, this.editor.schema) || isFormControlInteraction(event)) return
      const host = this.structuralHostAt(document.getSelection()?.anchorNode ?? null)
      if(host) { this.structuralInput(event, host); return }
      if(!this.allowsSelection() || event.inputType.startsWith("delete") && this.atBoundary(event.inputType.toLowerCase().includes("backward") ? "backward" : "forward")) {
        event.preventDefault(); event.stopImmediatePropagation()
      }
      else if(event.inputType === "insertParagraph" && this.editingScope($.anchor)?.matches("h2")) {
        event.preventDefault(); event.stopImmediatePropagation(); this.enterHeading()
      }
      else if(event.inputType.startsWith("delete")) {
        event.preventDefault(); event.stopImmediatePropagation()
        this.editor.features.manipulation.deleteInput(event)
      }
    },
  }
  passiveListeners: DocumentListenerMap = {selectionchange: () => this.schedule()}
  private noteMutations(records: MutationRecord[]) {
    if(!records.some(isAuthoredMutation)) return
    this.conversionStateCache = null
    this.anchorsDirty = true
    if(records.some(record => record.type === "childList")) this.contentDirty = this.structureDirty = true
    if(records.some(record => record.type === "attributes" && ["class", "is", "role"].includes(record.attributeName ?? ""))) this.contentDirty = this.structureDirty = true
  }
  private schedule = () => {
    if(this.isEnabled && this.frame === null) this.frame = requestAnimationFrame(() => { this.frame = null; this.refresh() })
  }
  transformOverlay(target: HTMLElement) { return this.transformOverlays.get(target) ?? null }

  private refreshAnchors() {
    for(const {button, target} of this.placements) {
      const hidden = !target.isConnected || !this.editor.allows(this.actionPermissions.get(button) ?? "insert", target)
      if(button.hidden !== hidden) button.hidden = hidden
      if(this.anchorsDirty) this.anchors.bind(button, target, undefined, "::after")
    }
    if(!this.anchorsDirty) return
    for(const [target, overlay] of this.transformOverlays) {
      if(overlay.matches('[part~="transform-overlay-board-anchored"]')) this.anchors.bind(overlay, target)
      else this.anchors.release(overlay)
    }
    this.anchors.refresh()
    this.anchorsDirty = false
  }

  private refreshTransforms() {
    this.measuredTransforms = false
    let changed = false
    const selection = document.getSelection()
    const explicit = this.editor.features.selection.captureSelectedElement ?? $.selectedElement
    if(explicit && this.structuralPart(explicit)) setPresentationState(document.body, "structural-part-selected")
    else clearPresentationState(document.body, "structural-part-selected")
    const owner = explicit ?? selection?.anchorNode ?? null
    const target = this.active ? (this.partRole(owner) === "group" ? owner
      : this.containingCard(owner) ?? this.containingColumn(owner) ?? this.editingScope(owner)?.parentElement) : null
    const hovered = presentationStateElements(document, "element-hovered", "toolbox-heading-hovered")[0] ?? null
    const hoverTarget = hovered instanceof HTMLElement && this.partRole(hovered) ? hovered : null
    const targets = (this.active && (this.drag || this.pressedHandle)
      ? Array.from(this.transformOverlays.keys()) : [hoverTarget ?? target])
      .filter((target): target is HTMLElement => target instanceof HTMLElement && target.isConnected
        && Boolean(this.partRole(target)) && this.editor.allows("select", target))
    const matrices = new WeakMap<Element, DOMMatrix>()
    const frames = targets.map(target => ({
      target,
      geometry: this.editor.features.transformation.boxTransformed(target, matrices)
        ? this.editor.features.transformation.boxGeometry(target, true, matrices).styles : null,
    }))
    for(const [target, overlay] of this.transformOverlays) {
      if(!targets.includes(target) || overlay.id !== `◆board-transform-${this.partRole(target)}`) {
        this.anchors.release(overlay)
        overlay.remove()
        this.transformOverlays.delete(target)
        changed = true
      }
    }
    for(const {target, geometry} of frames) {
      let overlay = this.transformOverlays.get(target)
      const role = this.partRole(target)!
      const structuralHost = this.structuralHostAt(target)
      const column = this.containingColumn(target)
      const columnNumber = column ? this.columns().indexOf(column) + 1 : 0
      const label = this.structuralPart(target)?.label ?? (!column ? "group" : role === "column" ? `column ${columnNumber}`
        : `card ${this.cards(column).indexOf(target) + 1} in column ${columnNumber}`)
      if(!overlay) {
        changed = true
        overlay = this.editor.features.transformation.createFlowOverlay(`◆board-transform-${role}`, role)
        this.transformOverlays.set(target, overlay)
        this.editor.addAppendix(overlay)
        const selectTarget = () => {
          if(this.boardAt(target) && !this.editor.isEditingLocked && target.isConnected && this.partRole(target)
            && $.selectedElement !== target && this.editor.allows("select", target)) {
            this.editor.features.selection.withoutSelectionScroll(() => this.editor.features.selection.selectElement(target))
          }
        }
        overlay.addEventListener("pointerdown", event => { if(event.button === 0) selectTarget() }, {capture: true})
        overlay.addEventListener("click", selectTarget, {capture: true})
        if(!structuralHost && isBoardColumn(target)) {
          const grouper = document.createElement("button")
          grouper.type = "button"; grouper.setAttribute("part", "transform-overlay-button transform-overlay-board-control transform-overlay-group")
          grouper.addEventListener("pointerdown", event => event.preventDefault())
          grouper.addEventListener("click", event => { this.setGrouping("new", target); event.stopPropagation() })
          overlay.append(grouper)
        }
        for(const handle of overlay.querySelectorAll<HTMLElement>('[data-transform-mode="move"]')) {
          handle.draggable = true
          handle.addEventListener("pointerdown", event => {
            if(event.button !== 0 || this.editor.isEditingLocked || !this.editor.allows("move", target)) return
            this.pressedHandle = true
            event.stopPropagation()
          })
          handle.addEventListener("dragstart", event => this.startDrag(event, target))
          handle.addEventListener("dragend", () => this.endDrag())
          handle.addEventListener("click", event => {
            if(target.isConnected && this.partRole(target) && !this.editor.isEditingLocked
              && this.editor.allows("select", target)) this.editor.features.selection.selectElement(target)
            event.stopPropagation()
          })
        }
        overlay.querySelector<HTMLElement>('[data-transform-mode="scale"]')?.addEventListener("pointerdown", event => {
          if(target.isConnected && this.partRole(target) !== "group" && this.editor.allows("style", target)) this.editor.features.transformation.startFlowScale(event, target)
          event.stopPropagation()
        })
        const deleter = overlay.querySelector<HTMLButtonElement>('[part~="transform-overlay-delete"]')!
        deleter.addEventListener("pointerdown", event => event.preventDefault())
        deleter.addEventListener("click", event => {
          if(structuralHost) this.runStructuralAction(structuralHost, "remove-part", target, target)
          else if(role === "column") this.removeColumn(target)
          else if(role === "group") this.removeGroup(target)
          else this.removeCard(target)
          event.stopPropagation()
        })
      }
      const anchored = !geometry
      if(overlay.matches('[part~="transform-overlay-board-anchored"]') !== anchored) this.anchorsDirty = true
      setPart(overlay, "transform-overlay-board-anchored", anchored)
      if(geometry) {
        this.measuredTransforms = true
        for(const [property, value] of Object.entries(geometry)) {
          if(overlay.style.getPropertyValue(property) !== value) overlay.style.setProperty(property, value)
        }
      }
      else for(const property of ["left", "top", "width", "height", "transform"]) {
        if(overlay.style.getPropertyValue(property)) overlay.style.removeProperty(property)
      }
      setPart(overlay, "transform-overlay-board-selected", explicit === target)
      setPart(overlay, "transform-overlay-board-hovered", target === hoverTarget)
      if(structuralHost) this.refreshStructuralPartActions(overlay, structuralHost, target, explicit === target)
      overlay.querySelectorAll<HTMLButtonElement>("button").forEach(button => {
        if(button.hasAttribute("data-structural-action")) return
        if(button.matches('[part~="transform-overlay-permissions"]')) return
        const grouping = button.getAttribute("part")?.split(" ").includes("transform-overlay-group")
        const action = grouping ? "Create group for" : button.dataset.transformMode === "move" ? "Move" : button.dataset.transformMode === "scale" ? "Resize" : "Delete"
        const permission = button.dataset.transformMode === "move" ? "move" : button.dataset.transformMode === "scale" ? "style" : "delete"
        const title = `${action} ${label}`
        if(button.title !== title) button.title = title
        if(button.getAttribute("aria-label") !== title) button.setAttribute("aria-label", title)
        if(button.disabled !== this.editor.isEditingLocked) button.disabled = this.editor.isEditingLocked
        const hidden = grouping ? !this.groupingState(target)?.canCreate
          : structuralHost && permission === "delete" ? !this.structuralActions(structuralHost, target).some(action => action.id === "remove-part" && action.target === target)
          : !this.editor.allows(permission, target)
        if(button.hidden !== hidden) button.hidden = hidden
        setPart(button, "transform-overlay-board-control-selected", explicit === target)
      })
      for(const handle of overlay.querySelectorAll<HTMLElement>('[data-transform-mode="move"]')) {
        const draggable = !this.editor.isEditingLocked && this.editor.allows("move", target)
        const hidden = !this.editor.allows("move", target)
        if(handle.draggable !== draggable) handle.draggable = draggable
        if(handle.hidden !== hidden) handle.hidden = hidden
      }
      const resizeHandle = overlay.querySelector<HTMLElement>('[data-transform-mode="scale"]')
      if(resizeHandle) {
        const hidden = !this.editor.allows("style", target)
        if(resizeHandle.hidden !== hidden) resizeHandle.hidden = hidden
      }
    }
    if(changed) {
      this.anchorsDirty = true
      if(!this.editor.options.reader) this.editor.features.distribution.refreshSelection()
    }
  }

  private refreshStructuralPartActions(overlay: HTMLElement, host: HTMLElement, target: HTMLElement, selected: boolean) {
    const actions = this.structuralActions(host, target).filter(action => action.placement === "controls" && action.id !== "remove-part" && action.target === target)
    for(const button of overlay.querySelectorAll<HTMLButtonElement>("[data-structural-action]")) {
      if(!actions.some(action => action.id === button.dataset.structuralAction)) button.remove()
    }
    for(const action of actions) {
      let button = Array.from(overlay.querySelectorAll<HTMLButtonElement>("[data-structural-action]")).find(button => button.dataset.structuralAction === action.id)
      if(!button) {
        button = document.createElement("button")
        button.type = "button"
        button.dataset.structuralAction = action.id
        button.setAttribute("part", "transform-overlay-button transform-overlay-board-control transform-overlay-group")
        button.addEventListener("pointerdown", event => event.preventDefault())
        button.addEventListener("click", event => {
          this.runStructuralAction(host, action.id, target, target)
          event.stopPropagation()
        })
        overlay.append(button)
      }
      button.title = t(action.label)
      button.setAttribute("aria-label", button.title)
      button.disabled = this.editor.isEditingLocked
      setPart(button, "transform-overlay-board-control-selected", selected)
    }
  }

  refresh() {
    if(!this.controls) return
    this.noteMutations(this.observer?.takeRecords() ?? [])
    if(this.contentDirty) { this.ensureContent(); this.contentDirty = false }
    this.hoveredBoard = this.boardAt(this.hoveredBoard)
    const captured = this.editor.features.selection.captureSelectedElement
    const root = this.hoveredBoard ?? this.boardAt(captured) ?? this.root
    const structure = this.structure(root)
    const active = Boolean(structure || isBoardRoot(root))
    const nextControlsRoot = structure ? root : null
    const shiftedControls = this.structuralControlsRoot !== nextControlsRoot
    if(shiftedControls) {
      if(this.structuralControlsRoot) clearPresentationState(this.structuralControlsRoot, "structural-controls")
      if(nextControlsRoot) setPresentationState(nextControlsRoot, "structural-controls")
      this.structuralControlsRoot = nextControlsRoot
    }
    if(this.controls.hidden === active) this.controls.hidden = !active
    const toolbarLabel = t(structure?.label ?? "Board actions")
    if(this.controls.getAttribute("aria-label") !== toolbarLabel) this.controls.setAttribute("aria-label", toolbarLabel)
    if(this.drag && !this.validDrag()) this.endDrag()
    const changed = this.placements.at(-1)?.target !== root
    const columns = active && !structure ? this.structureDirty || changed ? boardColumns(root) : this.columnsCache : []
    const groups = active && !structure ? this.structureDirty || changed ? Array.from(root.children).filter(isBoardGroup) : this.groupsCache : []
    this.structureDirty = false
    const locked = this.editor.isEditingLocked
    const structuralActions = structure ? this.structuralActions(root, captured ?? $.selectedElement ?? document.getSelection()?.anchorNode ?? null)
      .filter(action => action.placement === "after") : []
    const permissionSignature = JSON.stringify(structure ? structuralActions.map(action => [action.id, action.label, action.text])
      : [this.editor.allows("insert", root), ...columns.map(column => this.editor.allows("insert", column))])
    const actionTargetsChanged = Boolean(structure && (shiftedControls || structuralActions.some((action, index) => this.placements[index]?.target !== action.target)))
    if(!this.drag && !this.pressedHandle && (active && (structure ? actionTargetsChanged : changed) || !active && this.placements.length
      || groups.length !== this.groupsCache.length || groups.some((group, i) => group !== this.groupsCache[i]) || locked !== this.locked || columns.length !== this.columnsCache.length || columns.some((column, i) => column !== this.columnsCache[i]) || permissionSignature !== this.permissionSignature)) {
      this.columnsCache = columns; this.groupsCache = groups; this.locked = locked
      this.permissionSignature = permissionSignature
      this.controls.replaceChildren(); this.placements = []
      // Clip fixed appendix buttons at the embedded board's scrollport.
      if(active && root !== getDocumentRoot()) {
        this.anchors.bind(this.controls, root, "inset:anchor(top) auto auto anchor(left);width:anchor-size(width);height:anchor-size(height);clip-path:inset(0)")
      }
      else this.anchors.release(this.controls)
      this.anchorsDirty = true
      const button = (label: string, text: string, target: HTMLElement, position: typeof this.placements[number]["position"], run: () => unknown, values = {}, permission: StructuralPermission = "insert") => {
        const button = document.createElement("button")
        button.type = "button"; button.disabled = locked
        localizeControl(button, () => {
          button.title = t(label, values)
          button.setAttribute("aria-label", button.title)
          button.textContent = t(text)
        })
        button.hidden = !this.editor.allows(permission, target)
        this.actionPermissions.set(button, permission)
        button.setAttribute("part", `board-${position}`)
        button.addEventListener("pointerdown", event => event.preventDefault())
        button.addEventListener("click", () => { run() })
        this.controls!.append(button); this.placements.push({button, target, position})
      }
      columns.forEach((column, i) => {
        button("Add card to column {number}", "+ Add card", column, "add-card", () => this.addCard(column), {number: i + 1})
      })
      if(structure) for(const action of structuralActions) {
        button(action.label, action.text ?? action.label, action.target,
          action.target === root ? "add-column" : "add-card", () => this.runStructuralAction(root, action.id, action.target, action.target), {}, action.permission)
      }
      else if(active) button("Add column", "+ Add column", root, "add-column", () => this.addColumn(root))
    }
    this.refreshTransforms()
    this.refreshAnchors()
    if(this.measuredTransforms) this.schedule()
  }

  enable() {
    if(this.isEnabled) return
    super.enable()
    setStructuralChildrenResolver((parent, nodes, complete) => {
      const host = this.structuralHostAt(parent)
      return host ? this.structure(host)?.allowsChildren?.(parent, nodes, complete) ?? null : null
    })
    setStructuralPresentationResolver(element => {
      const host = this.structuralHostAt(element)
      const presentation = host && this.structure(host)?.presentation?.(element)
      return presentation && typeof presentation.name === "string" && typeof presentation.icon === "string"
        ? {...presentation, literalName: true} : null
    })
    if(documentLayoutMode() === "board") this.ensureStyles()
    this.controls = document.createElement("div"); this.controls.setAttribute("part", "board-actions"); this.controls.contentEditable = "false"
    this.controls.setAttribute("role", "toolbar")
    const controls = this.controls
    localizeControl(controls, () => {
      if(!this.structuralControlsRoot) controls.setAttribute("aria-label", t("Board actions"))
    })
    this.editor.addAppendix(this.controls)
    this.dropIndicator = document.createElement("div"); this.dropIndicator.setAttribute("part", "board-drop-indicator"); this.dropIndicator.hidden = true
    this.editor.addAppendix(this.dropIndicator)
    this.stylesheet = createStylesheet(`
      [part=board-drop-indicator] {position:fixed;z-index:3;pointer-events:none;border-radius:2px;background:#3977c7}
      [part=board-drop-indicator][hidden] {display:none}
      [part~=board-actions] {position:fixed;inset:0;z-index:2;pointer-events:none}
      [part~=board-actions][hidden], [part~=board-actions] button[hidden] {display:none}
      [part~=board-actions] button {position:fixed;pointer-events:auto;padding:1rem;border:1px dashed #9299a2;background:transparent;color:#707780;font:13px/1.2 system-ui;cursor:pointer;box-sizing:border-box;white-space:normal;overflow-wrap:break-word;user-select:none;-webkit-user-select:none;transition:background-color .12s,border-color .12s,color .12s}
      [part~=board-add-card] {border-radius:.5rem}
      [part~=board-add-column] {border-radius:.75rem}
      [part~=board-actions] button:hover:enabled {background:#7077800c;border-color:#626972;color:#4e555e}
      [part~=board-actions] button:active:enabled {background:#70778020;border-color:#4e555e;color:#343b44}
      [part~=board-actions] button:focus-visible {outline:2px solid #3977c7;outline-offset:2px}
      [part~=board-actions] button:disabled {opacity:.4;cursor:default}
      @media print {[part~=board-actions], [part=board-drop-indicator] {display:none}}
    `)
    this.editor.appendix.adoptedStyleSheets = [...this.editor.appendix.adoptedStyleSheets, this.stylesheet]
    // Authored layout styles remain portable, but the strict editing CSP
    // blocks their <style> element. Use the bundled CSS for editing too.
    const controlsCSS = `
      body.ww-board > section.ww-board-group:not([is]) > h2:not([is]) {--ww-placeholder:"Group heading"}
      body.ww-board {padding-right:1.25rem}
      body.ww-board::after {content:"";box-sizing:border-box;flex:0 0 min(450px, calc(100vw - 2.5rem));width:min(450px, calc(100vw - 2.5rem));height:10rem;align-self:flex-start;border-radius:.75rem;pointer-events:none}
      ${boardColumnSelector()} {min-width:min(10rem, calc(100vw - 2.5rem));padding-bottom:1rem}
      ${boardColumnSelector("::after")} {content:"";box-sizing:border-box;flex:0 0 auto;width:100%;height:calc(1.5rem + 1lh + 6px);border-radius:.5rem;pointer-events:none}
      @media print {body.ww-board::after, ${boardColumnSelector("::after")} {display:none}}
    `
    this.layoutStylesheet = createStylesheet(boardStyles + controlsCSS
      + boardWidgetStyles.replaceAll(boardWidgetSelector, boardWidgetSelector + ":not(:state(ww-structured-layout))")
      + controlsCSS.replaceAll("body.ww-board", boardWidgetSelector + ":not(:state(ww-structured-layout))")
      + boardBlockStyles.replaceAll(boardBlockSelector, boardBlockSelector + ":not(:state(ww-structured-layout))") + controlsCSS.replaceAll("body.ww-board", boardBlockSelector + ":not(:state(ww-structured-layout))")
        .replaceAll("100vw - 2.5rem", "100cqi").replaceAll("450px", "12rem"))
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, this.layoutStylesheet]
    this.observer = new MutationObserver(records => { this.noteMutations(records); this.schedule() }); this.observer.observe(document.body, {subtree: true, childList: true, attributes: true, attributeOldValue: true})
    this.refresh()
  }
  disable() {
    const target = this.editor.features.transformation.target
    if(target && (isBoardColumn(target) || isBoardCard(target))) this.editor.features.transformation.clearTransform()
    this.endDrag(); this.dropIndicator?.remove(); this.dropIndicator = null
    super.disable(); this.observer?.disconnect(); this.observer = null
    if(this.frame !== null) cancelAnimationFrame(this.frame)
    this.hoveredBoard = null
    if(this.structuralControlsRoot) clearPresentationState(this.structuralControlsRoot, "structural-controls")
    this.structuralControlsRoot = null
    clearPresentationState(document.body, "structural-part-selected")
    setStructuralPresentationResolver()
    setStructuralChildrenResolver()
    this.frame = null; this.controls?.remove(); this.controls = null
    if(this.stylesheet && document.body.shadowRoot) document.body.shadowRoot.adoptedStyleSheets = document.body.shadowRoot.adoptedStyleSheets.filter(sheet => sheet !== this.stylesheet)
    this.stylesheet = null; this.columnsCache = []; this.groupsCache = []; this.placements = []
    this.structureDirty = this.contentDirty = this.anchorsDirty = true; this.conversionStateCache = null
    if(this.layoutStylesheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== this.layoutStylesheet)
    this.layoutStylesheet = null
    this.anchors.destroy(); this.measuredTransforms = false
    for(const overlay of this.transformOverlays.values()) overlay.remove()
    this.transformOverlays.clear()
    if(!this.editor.options.reader) this.editor.features.distribution.refreshSelection()

  }
}
