import {localizeControl, t} from "../site-language"
import {batchPresentationStates, clearPresentationState, hasPresentationState, presentationStateElements, setPresentationState} from "../presentation-state.js"
import {createAnchorPositioner} from "../anchor-positioning.js"
import {EditorFeature} from "."
import {remapPastedAuthoredIds} from "../authored-identities"
import {distributionInstructionNode, isDistributionCarrier} from "../distribution-dom"
import {popupContentAncestor} from "../element-names"
import {isAuthoredMutation} from "../editor-artifacts"
import {clipboardText, clipboardTransferContent, writeClipboardTransfer} from "../clipboard"
import type {Transaction} from "yjs"
import {$, atomicEditingContainer, caretRect, fixedClientX, authoredClassValue, captureRangeIdentity, cloneWithoutEditorMarkers, createStylesheet, figureSelectionTarget, getInertDocument, isAppendixInteraction, isAtomicEditingElement, isOutOfFlow, modifierKeyDown, nodeEdgeRect, plainTextFromDOM, removeEditorMarker, textPointAtOffset} from "../utility"
import {
  buildTableMap,
  canGroupTableRows,
  copyTablePolicy,
  setTableRowGroups,
  setTableRowCellType,
  cellForNode,
  clearTableMarkers,
  completeCellRectangle,
  createTable,
  maximumTableMapSlots,
  placementForCell,
  placementsInRectangle,
  tableCellSelector,
  tableForNode,
  type TableCellPlacement,
  type TableMap,
  type TableSelectionState,
} from "../table"

type CellRectangle = {top: number, left: number, bottom: number, right: number}
type TableSide = "above" | "below" | "left" | "right"
type TableCellStyle = "background-color" | "border-color" | "border-style" | "border-width"
type TableResizeEdge = {table: HTMLTableElement, column: number}
type SelectionPoint = {node: Node, offset: number}
type ResizeStyle = {previousStyle?: string | null, writtenStyle: string | null, externallyStyled?: boolean}
type CellResize = ResizeStyle & {width: number}

const resizeDragThreshold = 4
const tableGapOffset = 8

// A cell owns its instruction even when every editable child is replaced.
// Pasting into an unconfigured cell can bring the source cell's policy.
function replaceCellContents(cell: HTMLTableCellElement, nodes: Node[] = []) {
  const policy = distributionInstructionNode(cell)
  if(policy) cell.replaceChildren(...nodes.filter(node => !isDistributionCarrier(node)), policy)
  else cell.replaceChildren(...nodes)
}

// A merged cell can represent just one cell policy and belongs to the
// first row. Both local and inherited row restrictions must survive.
function canMergeCells(cells: HTMLTableCellElement[]) {
  if(cells.length < 2) return false
  const first = cells[0], row = first.parentElement!
  const policy = distributionInstructionNode(first), rowPolicy = distributionInstructionNode(row)
  let previous = row
  for(const cell of cells) {
    const other = distributionInstructionNode(cell)
    if(policy?.nodeType !== other?.nodeType || policy?.data !== other?.data) return false
    if(cell.parentElement === previous) continue
    previous = cell.parentElement!
    if(previous.parentElement !== row.parentElement) return false
    const inherited = distributionInstructionNode(previous)
    if(rowPolicy?.nodeType !== inherited?.nodeType || rowPolicy?.data !== inherited?.data) return false
  }
  return true
}

function cellTagForRow(row: HTMLTableRowElement) {
  const cells = Array.from(row.children).filter(child => child.matches(tableCellSelector))
  return cells.length && cells.every(cell => cell.matches("th")) ? "th" : "td"
}

function newCellForRow(row: HTMLTableRowElement, source?: HTMLTableCellElement | null, tag?: "td" | "th") {
  const cell = document.createElement(tag ?? (source?.localName === "th" ? "th" : source?.localName === "td" ? "td" : cellTagForRow(row)))
  if(source) {
    Array.from(source.attributes).forEach(attribute => {
      if(attribute.name !== "id" && attribute.name !== "rowspan" && attribute.name !== "colspan"
        && attribute.name !== "class") cell.setAttribute(attribute.name, attribute.value)
    })
    const authoredClasses = authoredClassValue(source.getAttribute("class")).split(" ").filter(Boolean)
    if(authoredClasses.length) cell.classList.add(...authoredClasses)
  }
  return cell as HTMLTableCellElement
}

function inlineWidthInPixels(element: HTMLElement) {
  const inlineWidth = element.style.getPropertyValue("width").trim()
  if(!inlineWidth) return null
  const parsePixels = (value: string) => {
    const match = value.trim().match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))px$/i)
    return match ? Number.parseFloat(match[1]) : null
  }
  const width = parsePixels(inlineWidth) ?? parsePixels(getComputedStyle(element).width)
  if(width === null) return null
  return Number.isFinite(width) && width > 0 ? width : null
}

/** Native-HTML table editing. The authored table remains the document model;
 * this feature stores only transient cell-selection anchors and derives a
 * fresh rowspan/colspan occupancy map immediately before every command. */
export class TableFeature extends EditorFeature {
  protected handlesAppendixInteractions = true
  private gapOverlay: HTMLDivElement | null = null
  private gapStylesheet: CSSStyleSheet | null = null
  private gapFrame: number | null = null
  private gapResizeObserver: ResizeObserver | null = null
  private gapTable: HTMLTableElement | null = null
  private gapAnchorFailed = false
  private readonly gapAnchors = createAnchorPositioner()
  private gapNeedsScrollRefresh = false
  private readonly gapParentStyles = new WeakMap<HTMLElement, CSSStyleDeclaration>()
  private splitPreview = false
  private hoverTable: HTMLTableElement | null = null
  private gapControls: Array<{button: HTMLButtonElement, axis: "row" | "column", index: number, map: TableMap}> = []
  private touchResizeControls: Array<{button: HTMLButtonElement, edge: TableResizeEdge}> = []
  private touchPointerSeen = false
  private touchResizeGrip: HTMLButtonElement | null = null
  private anchorCell: HTMLTableCellElement | null = null
  private focusCell: HTMLTableCellElement | null = null
  private clipboardLifecycle = 0
  private initialCompositionCell: HTMLTableCellElement | null = null
  private dragPointerId: number | null = null
  private pendingCell: HTMLTableCellElement | null = null
  private pointerSelecting = false
  private textDragAnchor: SelectionPoint | null = null
  private observer: MutationObserver | null = null
  private refreshQueued = false
  private resizeHover: TableResizeEdge | null = null
  private resizeFrame: number | null = null
  private pendingResizeX: number | null = null
  private pendingResize: {
    edge: TableResizeEdge
    startX: number
    startY: number
  } | null = null
  private resize: {
    table: HTMLTableElement
    column: number
    cells: Map<HTMLTableCellElement, CellResize>
    checkedLayout?: boolean
    tableStyle?: ResizeStyle
    startX: number
    startWidth: number
    endUndoGroup: () => void
    ending?: boolean
    checkContent?: () => void
    refreshMarks?: () => void
    selection: {anchor: SelectionPoint, focus: SelectionPoint} | null
  } | null = null

  get hasCellSelection() {
    // selectCells parks the native caret at the anchor cell's start. A new
    // native range takes ownership immediately, even before selectionchange.
    if(!this.anchorCell?.isConnected || !this.focusCell?.isConnected
      || !$.isEmpty || $.anchor !== this.anchorCell || $.anchorOffset !== 0) return false
    const table = tableForNode(this.anchorCell)
    return table !== null && table === tableForNode(this.focusCell)
  }

  /** The connected logical focus of a rectangular cell selection. */
  get selectionFocusCell() {
    return this.hasCellSelection ? this.focusCell : null
  }

  /** A paste targets a cell only when the entire native selection is in it. */
  get pasteTargetCell() {
    if(this.hasCellSelection) return this.focusCell
    if(this.editor.features.selection.captureSelectedElement) return null
    const selected = $.selectedElement
    if(selected?.matches(tableCellSelector) && this.editableTable(tableForNode(selected))) return selected as HTMLTableCellElement
    const selection = document.getSelection()
    if(!selection?.rangeCount) return null
    const cell = cellForNode(selection.anchorNode)
    if(!cell || cell !== cellForNode(selection.focusNode) || !this.editableTable(tableForNode(cell))) return null
    for(const endpoint of [selection.anchorNode, selection.focusNode]) {
      if(popupContentAncestor(endpoint)) return null
      for(let node = endpoint instanceof Element ? endpoint : endpoint?.parentElement; node && node !== cell; node = node.parentElement) {
        if(node.localName.includes("-") || node.hasAttribute("is") || node.getAttribute("contenteditable") === "false") return null
      }
    }
    return cell
  }

  get selectedTable() {
    if(this.hasCellSelection) return tableForNode(this.anchorCell)
    const selected = $.selectedElement
    if(selected?.matches("table")) return selected as HTMLTableElement
    return tableForNode($.anchor)
  }

  enable() {
    if(this.isEnabled) return
    super.enable()
    document.body.querySelectorAll<HTMLTableElement>("table").forEach(table => {
      if(this.canEditStructure(table)) this.normalizeTable(table)
    })
    window.addEventListener("blur", this.finishResize)
    window.addEventListener("resize", this.scheduleGaps)
    document.addEventListener("webwriter-canvas-zoom", this.scheduleGaps)
    const FrameResizeObserver = document.defaultView?.ResizeObserver
    if(FrameResizeObserver) this.gapResizeObserver = new FrameResizeObserver(entries => {
      // A table can have a nonempty layout box while a cross-tree CSS
      // anchor resolves to zero size. Fall back to measured positions.
      if(this.gapTable && this.gapOverlay && !this.gapOverlay.hidden
        && entries.some(entry => entry.target === this.gapOverlay && !entry.contentRect.width && !entry.contentRect.height)) {
        this.gapAnchorFailed = true
      }
      this.scheduleGaps()
    })
    this.scheduleGaps()
    const FrameMutationObserver = document.defaultView?.MutationObserver
    if(FrameMutationObserver) {
      this.observer = new FrameMutationObserver(mutations => {
        const tables = new Set<HTMLTableElement>()
        for(const mutation of mutations) {
          if(mutation.type !== "childList" && !["rowspan", "colspan"].includes(mutation.attributeName ?? "")) continue
          const table = tableForNode(mutation.target)
          if(table) tables.add(table)
          mutation.addedNodes.forEach(node => {
            if(!(node instanceof Element)) return
            if(node instanceof HTMLTableElement) tables.add(node)
            node.querySelectorAll<HTMLTableElement>("table").forEach(table => tables.add(table))
          })
        }
        tables.forEach(table => { if(this.canEditStructure(table)) this.normalizeTable(table) })
        const hasAuthoredMutation = mutations.some(mutation => (
          mutation.type !== "attributes"
          || mutation.attributeName !== "class"
          || !(mutation.target instanceof Element)
          || authoredClassValue(mutation.oldValue, true) !== authoredClassValue(mutation.target.getAttribute("class"), true)
        ))
        if(hasAuthoredMutation) this.scheduleRefresh()
      })
      try {
        this.observer.observe(document.body, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeOldValue: true,
        })
      }
      catch {
        this.observer.disconnect()
        this.observer = null
      }
    }
  }

  disable() {
    if(!this.isEnabled) return
    this.clipboardLifecycle++
    this.splitPreview = false
    window.removeEventListener("blur", this.finishResize)
    window.removeEventListener("resize", this.scheduleGaps)
    document.removeEventListener("webwriter-canvas-zoom", this.scheduleGaps)
    this.gapResizeObserver?.disconnect()
    this.gapResizeObserver = null
    if(this.gapFrame !== null) cancelAnimationFrame(this.gapFrame)
    this.gapFrame = null
    this.gapAnchors.destroy()
    this.gapOverlay?.remove()
    this.gapOverlay = null
    this.gapControls = []
    this.touchResizeControls = []
    this.touchPointerSeen = false
    this.gapTable = null
    this.gapNeedsScrollRefresh = false
    this.hoverTable = null
    if(this.gapStylesheet) this.editor.appendix.adoptedStyleSheets = this.editor.appendix.adoptedStyleSheets.filter(sheet => sheet !== this.gapStylesheet)
    this.gapStylesheet = null
    this.observer?.disconnect()
    this.observer = null
    this.clearCellSelection(false)
    this.endPointerDrag()
    super.disable()
  }

  private scheduleRefresh = () => {
    if(this.refreshQueued) return
    this.refreshQueued = true
    queueMicrotask(() => {
      this.refreshQueued = false
      if(!this.isEnabled) return
      this.scheduleGaps()
      if(this.hasCellSelection) {
        this.applyCellMarkers()
        this.editor.postSelectionPath()
      }
      else if(this.anchorCell || this.focusCell) this.clearCellSelection()
    })
  }

  private scheduleGaps = () => {
    if(!this.isEnabled || this.gapFrame !== null) return
    this.gapFrame = requestAnimationFrame(() => {
      this.gapFrame = null
      this.renderGaps()
    })
  }

  private editableTable(table: HTMLTableElement | null): table is HTMLTableElement {
    if(!table?.isConnected || this.editor.isEditingLocked) return false
    for(let node: Element | null = table; node && node !== document.body; node = node.parentElement) {
      if(node.localName.includes("-") || node.hasAttribute("is") || node.getAttribute("contenteditable") === "false") return false
    }
    return document.body.contains(table)
  }

  canEditStructure(table: HTMLTableElement | null): table is HTMLTableElement {
    return this.editableTable(table) && (!this.editor.options.reader || this.editor.allows("edit", table)
      && Array.from(table.querySelectorAll("*")).every(child => this.editor.allows("edit", child)
        && child.getAttribute("contenteditable") !== "false"))
  }

  private canResize(table: HTMLTableElement) {
    return !this.editor.options.reader || this.editor.allows("style", table) && this.editor.allows("edit", table)
      && Array.from(table.querySelectorAll(tableCellSelector)).every(cell =>
        this.editor.allows("style", cell) && this.editor.allows("edit", cell))
  }

  private createGapOverlay() {
    this.gapStylesheet = createStylesheet(`
      .◆table-gaps { position: fixed; pointer-events: none; z-index: 10002; color: var(--sl-color-primary-400, #38bdf8); }
      .◆table-gaps button { position: absolute; width: 24px; height: 24px; padding: 0; margin: 0; border: 0;
        background: transparent; color: inherit; pointer-events: auto; cursor: pointer; transform: translate(-50%, -50%); }
      .◆table-gaps button::before { content: ''; position: absolute; width: 6px; height: 6px; border-radius: 50%;
        background: currentColor; left: 50%; top: 50%; transform: translate(-50%, -50%); }
      .◆table-gaps button::after { content: ''; position: absolute; inset: 4px; border-radius: 50%;
        background: linear-gradient(white, white) center / 8px 2px no-repeat,
          linear-gradient(white, white) center / 2px 8px no-repeat, var(--sl-color-primary-400, #38bdf8);
        opacity: 0; }
      .◆table-gaps button:is(:hover, :focus-visible)::after { opacity: 1; }
      .◆table-gaps button:focus-visible { outline: 2px solid white; border-radius: 50%; }
      .◆table-gaps button span { position: absolute; display: none; background: currentColor; pointer-events: none; }
      .◆table-gaps button:is(:hover, :focus-visible) span { display: block; }
      .◆table-gaps button[data-axis=column] span { left: 11px; top: 12px; width: 2px; height: var(--gap-length); }
      .◆table-gaps button[data-axis=row] span { left: 12px; top: 11px; height: 2px; width: var(--gap-length); }
      .◆table-gaps button[data-split-preview] span { display: block; left: ${12 + tableGapOffset}px;
        width: calc(var(--gap-length) - ${tableGapOffset}px); outline: 1px solid currentColor;
        box-shadow: 0 0 0 2px white; }
      .◆table-gaps button[data-column-resize] { width: 28px; height: 36px; touch-action: none; cursor: col-resize; }
      .◆table-gaps button[data-column-resize]::before { width: 12px; height: 22px; border-radius: 6px;
        background: repeating-linear-gradient(90deg, transparent 0 2px, white 2px 3px, transparent 3px 4px)
          center / 8px 8px no-repeat, currentColor; box-shadow: 0 0 0 1px white; }
      .◆table-gaps button[data-column-resize]::after { display: none; }
    `)
    this.editor.appendix.adoptedStyleSheets = [...this.editor.appendix.adoptedStyleSheets, this.gapStylesheet]
    this.gapOverlay = document.createElement("div")
    this.gapOverlay.className = "◆table-gaps"
    this.gapOverlay.setAttribute("role", "group")
    const overlay = this.gapOverlay
    localizeControl(overlay, () => overlay.setAttribute("aria-label", t("Insert table rows and columns")))
    this.editor.addAppendix(this.gapOverlay)
    return this.gapOverlay
  }

  private hideGaps() {
    this.gapNeedsScrollRefresh = false
    if(this.gapTable) this.gapResizeObserver?.disconnect()
    this.gapTable = null
    if(!this.gapOverlay) return
    this.gapOverlay.hidden = true
    this.gapAnchors.release(this.gapOverlay)
  }

  /** The fixed appendix is outside the scroll containers that clip the
   * authored table. Intersect their client boxes in overlay coordinates. */
  private gapClip(table: HTMLTableElement, left: number, top: number) {
    let clip: CellRectangle | undefined
    for(let parent = table.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      // Computed styles are live. Reuse them while the same table scrolls.
      let style = this.gapParentStyles.get(parent)
      if(!style) {
        style = getComputedStyle(parent)
        this.gapParentStyles.set(parent, style)
      }
      const x = style.overflowX || style.overflow, y = style.overflowY || style.overflow
      if((!x || x === "visible") && (!y || y === "visible")) continue
      this.gapResizeObserver?.observe(parent)
      const rect = parent.getBoundingClientRect()
      clip ??= {left: -left, top: -top, right: window.innerWidth - left, bottom: window.innerHeight - top}
      if(x && x !== "visible") {
        const scale = parent.offsetWidth ? rect.width / parent.offsetWidth : 1
        const start = rect.left + parent.clientLeft * scale - left
        clip.left = Math.max(clip.left, start)
        clip.right = Math.min(clip.right, start + parent.clientWidth * scale)
      }
      if(y && y !== "visible") {
        const scale = parent.offsetHeight ? rect.height / parent.offsetHeight : 1
        const start = rect.top + parent.clientTop * scale - top
        clip.top = Math.max(clip.top, start)
        clip.bottom = Math.min(clip.bottom, start + parent.clientHeight * scale)
      }
    }
    return clip
  }

  private clipGapControls(overlay: HTMLElement, clip?: CellRectangle) {
    if(!clip && !overlay.style.clipPath) return
    if(clip) {
      const {left, top} = clip
      const right = Math.max(left, clip.right), bottom = Math.max(top, clip.bottom)
      overlay.style.clipPath = `polygon(${left}px ${top}px, ${right}px ${top}px, ${right}px ${bottom}px, ${left}px ${bottom}px)`
    }
    else overlay.style.removeProperty("clip-path")
    // Clip paths constrain painting and hit testing, but not Tab navigation.
    // Button positions are already in the overlay's axes. No layout reads.
    for(const {button} of [...this.gapControls, ...this.touchResizeControls]) {
      const x = parseFloat(button.style.left), y = parseFloat(button.style.top)
      const outside = Boolean(clip && (x < clip.left || x >= clip.right || y < clip.top || y >= clip.bottom))
      if(button.inert !== outside) button.inert = outside
    }
  }

  private renderGaps() {
    // Keep the captured grip mounted and hit-testable for the full drag.
    if(this.touchResizeGrip) return
    const selected = this.selectedTable
    const table = this.pointerSelecting || this.resize ? null
      : this.splitPreview ? selected : this.editableTable(this.hoverTable) ? this.hoverTable : selected
    if(!this.canEditStructure(table)) {
      this.hideGaps()
      return
    }
    const map = buildTableMap(table)
    const matrices = new WeakMap<Element, DOMMatrix>()
    const geometry = this.editor.features.transformation.boxGeometry(table, true, matrices)
    const {matrix, corners: [origin], width, height, rect} = geometry
    if(!map.rows.length || !map.width || !width || !height
      || !matrix.is2D || Math.abs(matrix.a * matrix.d - matrix.b * matrix.c) < 1e-8) {
      this.hideGaps()
      // A table can gain a rendered box when scrolling reveals it.
      this.gapNeedsScrollRefresh = true
      return
    }
    const overlay = this.gapOverlay ?? this.createGapOverlay()
    if(this.gapTable !== table) {
      this.gapResizeObserver?.disconnect()
      this.gapResizeObserver?.observe(table)
      this.gapResizeObserver?.observe(document.body)
      this.gapTable = table
      this.gapAnchorFailed = false
      this.gapResizeObserver?.observe(overlay)
    }
    const anchored = !this.gapAnchorFailed && CSS.supports("position-anchor", "--ww-table")
    const clip = this.gapClip(table, anchored ? rect.left : -fixedClientX(0), anchored ? rect.top : 0)
    // Sticky rows or cells can move relative to the table itself.
    const checked = new Set<Element>([table])
    let needsScrollRefresh = !anchored
    const rtl = getComputedStyle(table).direction === "rtl"
    // Measure boundaries in the table's axes. Client bounding boxes lose the
    // edge positions at steep rotations; reuse the selection overlay geometry.
    const inverse = matrix.inverse()
    const localRect = (element: HTMLElement) => {
      for(let node: Element | null = element; !needsScrollRefresh && node && !checked.has(node); node = node.parentElement) {
        checked.add(node)
        const position = getComputedStyle(node).position
        needsScrollRefresh = position === "sticky" || position === "fixed"
      }
      const points = this.editor.features.transformation.boxGeometry(element, true, matrices).corners.map(point => {
        const x = point.x - origin.x, y = point.y - origin.y
        return {x: inverse.a * x + inverse.c * y, y: inverse.b * x + inverse.d * y}
      })
      const left = Math.min(...points.map(point => point.x)), right = Math.max(...points.map(point => point.x))
      return {left, right, width: right - left, top: Math.min(...points.map(point => point.y)), bottom: Math.max(...points.map(point => point.y))}
    }
    // Only the cells bordering a column gap contribute to its position. Most
    // cells in a tall table never need geometry for these controls.
    const cellRects = new Map<HTMLTableCellElement, ReturnType<typeof localRect>>()
    const cellRect = (cell: HTMLTableCellElement) => {
      let rect = cellRects.get(cell)
      if(!rect) { rect = localRect(cell); cellRects.set(cell, rect) }
      return rect
    }
    const rowRects = map.rows.map(localRect)
    const top = rowRects[0].top
    const bottom = rowRects.at(-1)!.bottom
    // Finish all measurements before updating any control styles. A layout
    // read after even one overlay write can flush the whole edited table.
    const columnPositions = Array.from({length: map.width + 1}, (_, index) => {
      const before = map.placements.find(cell => cell.column + cell.columnSpan === index)
      const after = map.placements.find(cell => cell.column === index)
      const end = before && cellRect(before.cell)[rtl ? "left" : "right"]
      const start = after && cellRect(after.cell)[rtl ? "right" : "left"]
      if(end !== undefined && start !== undefined) return (end + start) / 2
      if(end !== undefined || start !== undefined) return (end ?? start)!
      const cell = map.placements.find(cell => cell.column < index && cell.column + cell.columnSpan > index)
      if(!cell) return undefined
      const box = cellRect(cell.cell)
      return rtl ? box.right - box.width * (index - cell.column) / cell.columnSpan
        : box.left + box.width * (index - cell.column) / cell.columnSpan
    })
    this.gapNeedsScrollRefresh = needsScrollRefresh
    if(anchored) {
      overlay.style.removeProperty("inset")
      this.gapAnchors.bind(overlay, table)
    }
    else {
      overlay.style.inset = "0"
      this.gapAnchors.release(overlay)
    }
    overlay.hidden = false
    const left = anchored ? origin.x - rect.left : fixedClientX(origin.x)
    const topOffset = anchored ? origin.y - rect.top : origin.y
    const split = this.splitPreview ? this.splitRow(map) : null
    let controlIndex = 0
    for(const axis of ["column", "row"] as const) {
      const count = axis === "column" ? map.width : map.rows.length
      for(let index = 0; index <= count; index++) {
        let position: number
        if(axis === "row") {
          position = index === 0 ? top : index === count ? bottom : (rowRects[index - 1].bottom + rowRects[index].top) / 2
        }
        else {
          const column = columnPositions[index]
          if(column === undefined) continue
          position = column
        }
        let control = this.gapControls[controlIndex++]
        if(!control) {
          const button = document.createElement("button")
          button.type = "button"
          const line = document.createElement("span")
          line.setAttribute("aria-hidden", "true")
          button.append(line)
          overlay.append(button)
          control = {button, axis, index, map}
          this.gapControls.push(control)
        }
        Object.assign(control, {axis, index, map})
        control.button.dataset.axis = axis
        control.button.toggleAttribute("data-split-preview", axis === "row" && index === split)
        const {button} = control
        localizeControl(button, () => button.setAttribute("aria-label",
          t(axis === "row" ? "Insert row {number}" : "Insert column {number}", {number: index + 1})))
        const x = axis === "column" ? position : -tableGapOffset
        const y = axis === "row" ? position : top - tableGapOffset
        control.button.style.left = `${left + matrix.a * x + matrix.c * y}px`
        control.button.style.top = `${topOffset + matrix.b * x + matrix.d * y}px`
        control.button.style.transform = `translate(-50%, -50%) ${geometry.styles.transform}`
        control.button.style.setProperty("--gap-length", `${axis === "column" ? bottom - top + tableGapOffset : width + tableGapOffset}px`)
      }
    }
    this.gapControls.splice(controlIndex).forEach(control => control.button.remove())
    let gripIndex = 0
    if(!this.splitPreview && table === selected && !map.limited && this.canResize(table)
      && (this.touchPointerSeen || window.matchMedia("(any-pointer: coarse)").matches)) {
      for(let index = 1; index <= map.width; index++) {
        const x = columnPositions[index]
        if(x === undefined) continue
        let control = this.touchResizeControls[gripIndex++]
        if(!control) {
          const button = document.createElement("button")
          button.type = "button"
          button.dataset.columnResize = ""
          button.tabIndex = -1
          button.setAttribute("part", "table-column-resize")
          overlay.append(button)
          control = {button, edge: {table, column: index - 1}}
          this.touchResizeControls.push(control)
        }
        control.edge = {table, column: index - 1}
        const {button} = control
        localizeControl(button, () => button.setAttribute("aria-label", t("Resize column {number}", {number: index})))
        const y = top + 28
        button.style.left = `${left + matrix.a * x + matrix.c * y}px`
        button.style.top = `${topOffset + matrix.b * x + matrix.d * y}px`
        button.style.transform = `translate(-50%, -50%) ${geometry.styles.transform}`
      }
    }
    this.touchResizeControls.splice(gripIndex).forEach(control => control.button.remove())
    this.clipGapControls(overlay, clip)
  }

  private gapControl(event: Event) {
    return this.gapControls.find(control => event.composedPath().includes(control.button))
  }

  private insertAtGap(event: Event) {
    const control = this.gapControl(event)
    if(!control || this.gapOverlay?.hidden) return
    event.preventDefault()
    const {map: previous, axis, index} = control
    const table = previous.table
    if(!this.canEditStructure(table)) return
    const current = buildTableMap(table)
    // Do not reinterpret an old handle after a remote or widget structural edit.
    if(current.rows.length !== previous.rows.length || current.width !== previous.width
      || current.rows.some((row, index) => row !== previous.rows[index])
      || current.placements.length !== previous.placements.length
      || current.placements.some((cell, index) => {
        const old = previous.placements[index]
        return cell.cell !== old.cell || cell.row !== old.row || cell.column !== old.column
          || cell.rowSpan !== old.rowSpan || cell.columnSpan !== old.columnSpan
      })) {
      this.scheduleGaps()
      return
    }
    const endUndoGroup = this.editor.doc.beginUndoGroup()
    try {
      axis === "row" ? this.insertRowAt(table, index) : this.insertColumnAt(table, index)
      this.hoverTable = table
      this.scheduleGaps()
    }
    finally { endUndoGroup() }
  }

  private selectionMap() {
    const table = this.selectedTable
    return table ? buildTableMap(table) : null
  }

  private cellRectangle(map = this.selectionMap()): CellRectangle | null {
    if(!map || !this.hasCellSelection) return null
    const anchor = placementForCell(map, this.anchorCell)
    const focus = placementForCell(map, this.focusCell)
    return anchor && focus ? completeCellRectangle(map, anchor, focus) : null
  }

  get selectedCells() {
    return this.hasCellSelection ? this.selectedCellsIn(this.selectionMap()) : []
  }

  private selectedCellsIn(map: TableMap | null) {
    const rectangle = this.cellRectangle(map)
    return map && rectangle
      ? placementsInRectangle(map, rectangle.top, rectangle.left, rectangle.bottom, rectangle.right).map(({cell}) => cell)
      : []
  }

  private actionCells(map: TableMap, selected = this.selectedCellsIn(map)) {
    if(map.limited) return []
    if(selected.length) return selected
    const current = cellForNode($.anchor)
    if(current && tableForNode(current) === map.table) return [current]
    return map.placements.map(({cell}) => cell)
  }

  private actionRectangle(map: TableMap) {
    const selected = this.cellRectangle(map)
    if(selected) return selected
    const current = placementForCell(map, cellForNode($.anchor))
    if(current) return completeCellRectangle(map, current, current)
    return map.rows.length && map.width
      ? {top: 0, left: 0, bottom: map.rows.length - 1, right: map.width - 1}
      : null
  }

  private clearCellMarkers() {
    batchPresentationStates(document, () => {
      presentationStateElements(document, "table-cell-selected").forEach(cell => clearPresentationState(cell, "table-cell-selected"))
      clearPresentationState(document.body, "table-cell-selection")
    })
  }

  private applyCellMarkers() {
    const cells = this.selectedCells
    const selected = new Set(cells)
    batchPresentationStates(document, () => {
      presentationStateElements<HTMLTableCellElement>(document, "table-cell-selected").forEach(cell => {
        if(!selected.has(cell)) clearPresentationState(cell, "table-cell-selected")
      })
      cells.forEach(cell => setPresentationState(cell, "table-cell-selected"))
      setPresentationState(document.body, "table-cell-selection", Boolean(cells.length))
    })
  }

  clearCellSelection(post = true) {
    this.initialCompositionCell = null
    const hadSelection = this.hasCellSelection || Boolean(this.anchorCell || this.focusCell)
    this.hoverSplitTable(false)
    this.anchorCell = null
    this.focusCell = null
    if(!this.resize) this.clearPointerDrag()
    this.clearCellMarkers()
    if(post && hadSelection) this.editor.postSelectionPath()
  }

  /** Establishes a rectangular selection and expands it around merged cells. */
  selectCells(anchor: HTMLTableCellElement, focus: HTMLTableCellElement = anchor) {
    const table = tableForNode(anchor)
    if(!table || tableForNode(focus) !== table) return false
    const map = buildTableMap(table)
    if(!placementForCell(map, anchor) || !placementForCell(map, focus)) return false
    if(anchor !== this.anchorCell || focus !== this.focusCell) this.hoverSplitTable(false)
    const enteringCellSelection = !this.hasCellSelection
    this.editor.features.selection.clearElementTargets()
    this.anchorCell = anchor
    this.focusCell = focus
    $.move(anchor, 0)
    this.applyCellMarkers()
    this.editor.features.selection.processSelection()
    this.editor.postSelectionPath()
    if(enteringCellSelection) this.editor.postMarkState()
    return true
  }

  private headerRowCountAfterToggle(map: TableMap) {
    if(map.limited || !map.rows.length || !this.editableTable(map.table)) return null
    const current = map.rows.filter(row => row.parentElement?.localName === "thead").length
    const rectangle = this.cellRectangle(map)
    let count = current ? 0 : 1
    if(rectangle && rectangle.bottom >= current) {
      if(rectangle.top <= current && rectangle.left === 0 && rectangle.right === map.width - 1) count = rectangle.bottom + 1
      else if(this.anchorCell !== this.focusCell) return null
    }
    if(!count) return count
    if(!canGroupTableRows(map.table, map.rows.slice(0, count), "thead")) return null
    if(map.rows.length > 1 && map.rows.slice(0, count).some(row => row.parentElement?.localName === "tfoot")) return null
    // Moving rows into one group must neither cut a span nor grow a span
    // whose effective length was limited by its original row group.
    return map.placements.some(({cell, row, rowSpan}) => row < count && (row + rowSpan > count
      || row + rowSpan < count && (cell.rowSpan === 0 || cell.rowSpan > rowSpan))) ? null : count
  }

  private canToggleFooter(map: TableMap) {
    if(map.limited || !map.rows.length) return false
    const boundary = map.rows.length - 1
    if(!canGroupTableRows(map.table, [map.rows[boundary]], "tfoot")) return false
    return !map.placements.some(cell => cell.row < boundary && cell.row + cell.rowSpan > boundary)
  }

  getState(): TableSelectionState | undefined {
    const map = this.selectionMap()
    if(!map) return
    const selected = this.selectedCellsIn(map)
    const cells = this.actionCells(map, selected)
    const hasHeader = Boolean(map.table.querySelector(":scope > thead > tr"))
    const headerChange = this.headerRowCountAfterToggle(map)
    return {
      active: true,
      layout: this.editor.features.manipulation.getStyleState(["float"], figureSelectionTarget(map.table), false, true),
      cellSelection: this.hasCellSelection,
      rows: map.rows.length,
      columns: map.width,
      selectedCells: selected.length,
      canMerge: canMergeCells(selected),
      canSplit: cells.some(cell => {
        const placement = placementForCell(map, cell)
        return Boolean(placement && (placement.rowSpan > 1 || placement.columnSpan > 1))
      }),
      canSplitTable: this.splitRow(map) !== null,
      hasCaption: Boolean(map.table.caption),
      hasHeader,
      headerActive: hasHeader && (headerChange === null || headerChange === 0),
      hasFooter: Boolean(map.table.querySelector(":scope > tfoot > tr")),
      canToggleHeader: headerChange !== null,
      canToggleFooter: this.canToggleFooter(map),
    }
  }

  /** Adds only missing cells. Existing sections, cell types, attributes,
   * comments, captions, and merged cells are left intact. */
  normalizeTable(table: HTMLTableElement) {
    let map = buildTableMap(table)
    if(map.limited || this.editor.options.reader && !this.canEditStructure(table)) return map
    if(!map.rows.length) {
      const body = table.tBodies[0] ?? table.createTBody()
      body.insertRow().append(document.createElement("td"))
      map = buildTableMap(table)
    }
    const width = Math.max(1, map.width)
    const placements = new Map(map.placements.map(placement => [placement.cell, placement]))
    map.rows.forEach((row, rowIndex) => {
      const originals = Array.from(row.cells).map(cell => placements.get(cell)!)
      let nextIndex = 0
      for(let column = 0; column < width; column++) {
        if(map.matrix[rowIndex]?.[column]) continue
        while(originals[nextIndex] && originals[nextIndex].column < column) nextIndex++
        const cell = newCellForRow(row, undefined, row.parentElement?.localName === "thead" ? "th" : undefined)
        const next = originals[nextIndex]?.cell
        next ? next.before(cell) : row.append(cell)
      }
    })
    return buildTableMap(table)
  }

  private insertTable(rows: number, columns: number) {
    if(!Number.isSafeInteger(rows) || !Number.isSafeInteger(columns) || rows < 1 || columns < 1 || rows > 100 || columns > 100) {
      throw new RangeError("A table must contain between 1 and 100 rows and columns")
    }
    if(this.editor.features.manipulation.convertInsertion("table")) return
    const table = createTable(rows, columns)
    this.editor.features.manipulation.insert(table, 0, false, (this.editor.positioning.active) || undefined)
    return this.finishTableInsertion(table)
  }

  /** Lift a newly inserted table out of invalid parents, then select its first cell. */
  finishTableInsertion(table: Element) {
    if(!table.isConnected) return false
    while(table.isConnected && table.parentElement && !this.editor.schema.isContentValid(table.parentElement)) {
      const parent = table.parentElement
      $.selectElement(table)
      this.editor.features.manipulation.lift()
      if(table.parentElement === parent) break
    }
    const firstCell = table.querySelector<HTMLTableCellElement>(tableCellSelector)
    if(firstCell) this.selectCells(firstCell)
    else if(table.isConnected) $.selectElement(table)
    if(table.isConnected) this.editor.postSelectionPath(true)
    return table.isConnected
  }

  private splitRow(map: TableMap) {
    if(map.limited || !this.editableTable(map.table)) return null
    const rectangle = this.cellRectangle(map)
    if(!rectangle || rectangle.top !== rectangle.bottom || rectangle.left !== 0 || rectangle.right !== map.width - 1) return null
    return [rectangle.bottom + 1, rectangle.top].find(row => row > 0 && row < map.rows.length && !map.placements.some(placement =>
      placement.row < row && placement.row + placement.rowSpan > row)) ?? null
  }

  private hoverSplitTable(hovered: boolean) {
    if(this.splitPreview === hovered) return
    this.splitPreview = hovered
    if(!hovered) this.gapOverlay?.querySelector("[data-split-preview]")?.removeAttribute("data-split-preview")
    this.scheduleGaps()
  }

  private insertRow(side: Extract<TableSide, "above" | "below">) {
    const table = this.selectedTable
    if(!this.canEditStructure(table)) return
    const map = this.normalizeTable(table)
    const rectangle = this.actionRectangle(map)
    if(!rectangle) return
    if(side === "above") this.insertRowAt(table, rectangle.top)
    else this.insertRowAt(table, rectangle.bottom + 1, rectangle.bottom)
  }

  private insertRowAt(table: HTMLTableElement, boundary: number, sourceRow = boundary) {
    if(!this.canEditStructure(table)) return
    let map = this.normalizeTable(table)
    if(map.limited || boundary < 0 || boundary > map.rows.length) return
    if((map.rows.length + 1) * map.width > maximumTableMapSlots) return
    const row = document.createElement("tr")
    const sourceIndex = Math.min(sourceRow, map.rows.length - 1)
    const source = map.rows[sourceIndex]
    let parent = source.parentElement!
    const fromHeader = parent.localName === "thead"
    // Keep the header contiguous. An add gesture inside it inserts at the
    // start of the body, where the new row can be selected for promotion.
    if(fromHeader) while(map.rows[boundary]?.parentElement === parent) boundary++
    const before = map.rows[boundary - 1]?.parentElement
    const after = map.rows[boundary]?.parentElement
    if(fromHeader || parent.localName === "tfoot" && sourceIndex >= boundary && before !== parent) {
      const adjacent = fromHeader ? after : before
      parent = adjacent?.localName === "tbody" || adjacent === table ? adjacent
        : table.tBodies[0] ?? table.ownerDocument.createElement("tbody")
      if(!parent.parentNode) {
        table.insertBefore(parent, table.tFoot)
      }
    }
    const crossing = map.placements.filter(placement => map.rows[placement.row].parentElement === parent && placement.row < boundary
      && placement.row + placement.rowSpan > boundary)
    crossing.forEach(placement => {
      if(placement.cell.getAttribute("rowspan") !== "0") placement.cell.rowSpan = placement.rowSpan + 1
    })
    const next = map.rows.slice(boundary).find(candidate => candidate.parentElement === parent)
    const previous = map.rows.slice(0, boundary).reverse().find(candidate => candidate.parentElement === parent)
    if(next) parent.insertBefore(row, next)
    else if(previous) previous.after(row)
    else parent.append(row)
    const templateRow = source.parentElement === parent ? source : next ?? previous
    const template = templateRow ? map.matrix[map.rows.indexOf(templateRow)] : undefined
    for(let column = 0; column < map.width; column++) {
      if(crossing.some(placement => placement.column <= column && column < placement.column + placement.columnSpan)) continue
      row.append(newCellForRow(row, template?.[column]?.cell, parent.localName === "tfoot" ? undefined : "td"))
    }
    map = this.normalizeTable(table)
    const rowIndex = map.rows.indexOf(row)
    const cells = map.placements.filter(placement => placement.row === rowIndex).map(({cell}) => cell)
    if(cells.length) this.selectCells(cells[0], cells.at(-1)!)
  }

  private insertCellAt(map: TableMap, rowIndex: number, column: number, cell: HTMLTableCellElement) {
    const row = map.rows[rowIndex]
    const next = map.placements
      .filter(placement => placement.row === rowIndex && placement.column >= column)
      .sort((a, b) => a.column - b.column)[0]
    next ? next.cell.before(cell) : row.append(cell)
  }

  private insertColumn(side: Extract<TableSide, "left" | "right">) {
    const table = this.selectedTable
    if(!this.canEditStructure(table)) return
    let map = this.normalizeTable(table)
    const rectangle = this.actionRectangle(map)
    if(!rectangle) return
    this.insertColumnAt(table, side === "left" ? rectangle.left : rectangle.right + 1)
  }

  private insertColumnAt(table: HTMLTableElement, boundary: number) {
    if(!this.canEditStructure(table)) return
    let map = this.normalizeTable(table)
    if(map.limited || boundary < 0 || boundary > map.width) return
    if(map.rows.length * (map.width + 1) > maximumTableMapSlots) return
    const crossing = map.placements.filter(placement => placement.column < boundary
      && placement.column + placement.columnSpan > boundary)
    crossing.forEach(placement => placement.cell.colSpan = placement.columnSpan + 1)

    const inserted: HTMLTableCellElement[] = []
    map.rows.forEach((row, rowIndex) => {
      if(crossing.some(placement => placement.row <= rowIndex && rowIndex < placement.row + placement.rowSpan)) return
      const source = map.matrix[rowIndex]?.[Math.min(boundary, Math.max(0, map.width - 1))]?.cell
      const cell = newCellForRow(row, source)
      this.insertCellAt(map, rowIndex, boundary, cell)
      inserted.push(cell)
    })
    map = this.normalizeTable(table)
    const connected = inserted.filter(cell => cell.isConnected)
    if(connected.length) this.selectCells(connected[0], connected.at(-1)!)
  }

  private mergeCells() {
    const table = this.selectedTable
    if(!table || !this.hasCellSelection) return
    const selected = this.selectedCells
    if(!canMergeCells(selected)) return
    const map = this.normalizeTable(table)
    const rectangle = this.cellRectangle(map)
    if(!rectangle) return
    const placements = placementsInRectangle(map, rectangle.top, rectangle.left, rectangle.bottom, rectangle.right)
      .sort((a, b) => a.row - b.row || a.column - b.column)
    if(placements.length < 2) return
    const primary = placements[0].cell
    const policy = distributionInstructionNode(primary)
    placements.slice(1).forEach(({cell}) => {
      primary.append(...Array.from(cell.childNodes).filter(node => !isDistributionCarrier(node)))
      cell.remove()
    })
    if(policy) primary.append(policy)
    const rowSpan = rectangle.bottom - rectangle.top + 1
    const columnSpan = rectangle.right - rectangle.left + 1
    rowSpan > 1 ? primary.setAttribute("rowspan", String(rowSpan)) : primary.removeAttribute("rowspan")
    columnSpan > 1 ? primary.setAttribute("colspan", String(columnSpan)) : primary.removeAttribute("colspan")
    this.selectCells(primary)
  }

  private splitCells() {
    const table = this.selectedTable
    if(!table) return
    const map = this.normalizeTable(table)
    const targets = this.actionCells(map)
      .map(cell => placementForCell(map, cell))
      .filter((placement): placement is TableCellPlacement => Boolean(placement && (placement.rowSpan > 1 || placement.columnSpan > 1)))
    targets.forEach(placement => {
      placement.cell.removeAttribute("rowspan")
      placement.cell.removeAttribute("colspan")
      for(let row = placement.row; row < placement.row + placement.rowSpan; row++) {
        for(let column = placement.column; column < placement.column + placement.columnSpan; column++) {
          if(row === placement.row && column === placement.column) continue
          const current = buildTableMap(table)
          const cell = newCellForRow(current.rows[row], placement.cell)
          copyTablePolicy(placement.cell, cell)
          this.insertCellAt(current, row, column, cell)
        }
      }
    })
    if(targets[0]) this.selectCells(targets[0].cell)
  }

  private splitTable() {
    this.hoverSplitTable(false)
    const table = this.selectedTable
    if(!this.editableTable(table)) return
    const rowIndex = this.splitRow(buildTableMap(table))
    if(rowIndex === null) return
    const map = this.normalizeTable(table)
    const next = cloneWithoutEditorMarkers(table, false) as HTMLTableElement
    clearTableMarkers(next)
    next.removeAttribute("id")
    const sectionClones = new Map<Element, Element>()
    map.rows.slice(rowIndex).forEach(row => {
      const parent = row.parentElement!
      if(parent === table) next.append(row)
      else {
        let section = sectionClones.get(parent)
        if(!section) {
          const clone = cloneWithoutEditorMarkers(parent, false) as Element
          if(parent.localName === "thead") {
            section = next.ownerDocument.createElement("tbody")
            clone.removeAttribute("id")
            for(const attribute of clone.attributes) section.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
          }
          else section = clone
          sectionClones.set(parent, section)
          next.append(section)
        }
        section.append(row)
        if(parent.localName === "thead") setTableRowCellType(row, "td")
      }
    })
    for(const [parent, section] of sectionClones) copyTablePolicy(parent, section)
    copyTablePolicy(table, next)
    Array.from(table.children).filter(child => child.matches("thead, tbody, tfoot") && !child.querySelector("tr")).forEach(child => child.remove())
    table.after(next)
    const cell = next.querySelector<HTMLTableCellElement>(tableCellSelector)
    cell ? this.selectCells(cell) : $.selectElement(next)
  }

  private addCaption() {
    const table = this.selectedTable
    if(this.editor.isEditingLocked || !table || !this.editor.allows("style", table)) return
    const caption = table.caption ?? table.createCaption()
    if(table.firstElementChild !== caption) table.prepend(caption)
    this.clearCellSelection(false)
    $.move(caption, 0)
    this.editor.features.selection.processSelection()
    this.editor.postSelectionPath()
  }

  private toggleCaption() {
    const table = this.selectedTable
    if(this.editor.isEditingLocked || !table || !this.editor.allows("style", table)) return
    const caption = table.caption
    if(!caption) {
      this.addCaption()
      return
    }
    const selectionWasInCaption = Boolean($.anchor && caption.contains($.anchor))
    caption.remove()
    if(selectionWasInCaption) {
      const cell = table.querySelector<HTMLTableCellElement>(tableCellSelector)
      cell ? $.move(cell, 0) : $.selectElement(table)
    }
    this.editor.features.selection.processSelection()
    this.editor.postSelectionPath()
  }

  private setCellStyle(property: TableCellStyle, value: string) {
    const table = this.selectedTable
    if(!table) return
    const map = buildTableMap(table)
    this.editor.features.manipulation.setTableCellStyles(this.actionCells(map), {[property]: value})
    this.editor.postSelectionPath()
  }

  private toggleRowGroup(type: "thead" | "tfoot") {
    const table = this.selectedTable
    if(!table) return false
    const map = buildTableMap(table)
    const rows = map.rows
    const header = type === "thead" ? this.headerRowCountAfterToggle(map) : rows.length === 1 ? 0 : undefined
    if(header === null || type === "tfoot" && !this.canToggleFooter(map)) return false
    const footer = type === "tfoot" ? !table.querySelector(":scope > tfoot > tr") : rows.length === 1 ? false : undefined
    const endUndoGroup = this.editor.doc.beginUndoGroup()
    try {
      const anchor = this.hasCellSelection ? this.anchorCell : null
      const focus = this.hasCellSelection ? this.focusCell : null
      const selection = window.getSelection()
      const point = selection?.anchorNode && selection.focusNode ? {
        anchor: selection.anchorNode, anchorOffset: selection.anchorOffset,
        focus: selection.focusNode, focusOffset: selection.focusOffset,
      } : null
      const replacements = setTableRowGroups(table, header, footer)
      if(anchor && focus) {
        const nextAnchor = replacements.get(anchor) ?? anchor
        const nextFocus = replacements.get(focus) ?? focus
        if(nextAnchor.isConnected && nextFocus.isConnected) this.selectCells(nextAnchor, nextFocus)
        else this.clearCellSelection(false)
      }
      else if(point) {
        const nextAnchor = replacements.get(point.anchor as HTMLTableCellElement) ?? point.anchor
        const nextFocus = replacements.get(point.focus as HTMLTableCellElement) ?? point.focus
        if(nextAnchor.isConnected && nextFocus.isConnected) {
          $.selectRange(nextAnchor, point.anchorOffset, nextFocus, point.focusOffset)
        }
      }
      this.editor.features.selection.processSelection()
      this.editor.postSelectionPath()
    }
    finally { endUndoGroup() }
    return true
  }

  deleteSelection() {
    const selected = this.selectedCells
    const table = tableForNode(selected[0])
    const anchor = this.anchorCell, focus = this.focusCell
    if(!selected.length || !table || !anchor || !focus) return false

    const map = buildTableMap(table)
    const rectangle = this.cellRectangle(map)
    if(map.limited || !rectangle) return false
    const wholeRows = rectangle.left === 0 && rectangle.right === map.width - 1
    const wholeColumns = rectangle.top === 0 && rectangle.bottom === map.rows.length - 1
    if(!wholeRows && !wholeColumns) {
      selected.forEach(cell => replaceCellContents(cell))
      // The last cell in DOM order need not cover the bottom-right corner
      // of a merged rectangle. Clearing contents leaves both endpoints valid.
      this.selectCells(anchor, focus)
      return true
    }

    const selectedSet = new Set(selected)
    const placements = map.placements
    const selectedIndexes = placements.flatMap(({cell}, index) => selectedSet.has(cell) ? [index] : [])
    const first = selectedIndexes[0]
    const last = selectedIndexes.at(-1)!
    const nextCell = placements.slice(last + 1).find(({cell}) => !selectedSet.has(cell))?.cell
      ?? placements.slice(0, first).reverse().find(({cell}) => !selectedSet.has(cell))?.cell
    const rows = wholeRows ? map.rows.filter((row, index) => index >= rectangle.top && index <= rectangle.bottom
      && map.matrix[index]?.some(placement => placement && selectedSet.has(placement.cell))) : []

    this.clearCellSelection(false)
    selected.forEach(cell => cell.remove())
    rows.forEach(row => row.remove())

    const hasCells = Array.from(table.querySelectorAll(tableCellSelector)).some(cell => tableForNode(cell) === table)
    if(!hasCells && table.isConnected) {
      $.selectGap(table, "before")
      table.remove()
      this.editor.features.selection.processSelection()
      this.editor.postSelectionPath()
    }
    else if(nextCell?.isConnected) this.selectCells(nextCell)
    else if(table.isConnected) {
      $.selectElement(table)
      this.editor.features.selection.processSelection()
      this.editor.postSelectionPath()
    }
    return true
  }

  private clipboardFragment() {
    const map = this.selectionMap()
    const rectangle = this.cellRectangle(map)
    if(!map || !rectangle) return null
    const table = getInertDocument(document).createElement("table")
    const body = table.createTBody()
    for(let rowIndex = rectangle.top; rowIndex <= rectangle.bottom; rowIndex++) {
      const row = body.insertRow()
      map.placements
        .filter(placement => placement.row === rowIndex && placement.column <= rectangle.right
          && placement.column + placement.columnSpan - 1 >= rectangle.left)
        .sort((a, b) => a.column - b.column)
        .forEach(placement => {
          const clone = cloneWithoutEditorMarkers(placement.cell, true, {inert: true}) as HTMLTableCellElement
          const rowSpan = Math.min(placement.rowSpan, rectangle.bottom - placement.row + 1)
          const columnSpan = Math.min(placement.columnSpan, rectangle.right - placement.column + 1)
          rowSpan > 1 ? clone.setAttribute("rowspan", String(rowSpan)) : clone.removeAttribute("rowspan")
          columnSpan > 1 ? clone.setAttribute("colspan", String(columnSpan)) : clone.removeAttribute("colspan")
          row.append(clone)
        })
    }
    clearTableMarkers(table)
    const fragment = table.ownerDocument.createDocumentFragment()
    fragment.append(table)
    const {clipboardHTML: html} = this.editor.serializeClipboardFragment(fragment)
    const exported = buildTableMap(table)
    const plain = Array.from({length: rectangle.bottom - rectangle.top + 1}, (_, rowOffset) =>
      Array.from({length: rectangle.right - rectangle.left + 1}, (_, columnOffset) => {
        const cell = exported.matrix[rowOffset]?.[columnOffset]?.cell
        return cell ? plainTextFromDOM(cell, element => this.editor.schema.isBlock(element)) : ""
      },
      ).join("\t"),
    ).join("\n")
    return {table, html, plain}
  }

  /** Missing clipboard capabilities return false. Permission and runtime
   * failures reject so command callers receive an actionable failure. */
  async copy() {
    const content = this.clipboardFragment()
    if(!content || typeof ClipboardItem !== "function" || !navigator.clipboard?.write) return false
    await navigator.clipboard.write([new ClipboardItem({
      "text/html": content.html,
      "text/plain": content.plain,
    })])
    return true
  }

  async cut() {
    const table = this.selectedTable
    if(!this.isEnabled || !this.editableTable(table)) return false
    const lifecycle = this.clipboardLifecycle
    const anchor = this.anchorCell
    const focus = this.focusCell
    const selected = this.selectedCells
    const snapshot = selected.map(cell => {
      const range = cell.ownerDocument.createRange()
      range.selectNodeContents(cell)
      return {cell, parent: cell.parentNode, html: (cloneWithoutEditorMarkers(cell, true, {inert: true}) as Element).outerHTML,
        identity: captureRangeIdentity(range)}
    })
    const copied = await this.copy()
    if(!copied || !this.isEnabled || lifecycle !== this.clipboardLifecycle || !this.editableTable(table)
      || this.anchorCell !== anchor || this.focusCell !== focus) return false
    const current = this.selectedCells
    if(current.length !== selected.length || current.some((cell, index) => cell !== selected[index])) return false
    if(snapshot.some(({cell, parent, html, identity}) => {
      if(cell.parentNode !== parent || tableForNode(cell) !== table
        || (cloneWithoutEditorMarkers(cell, true, {inert: true}) as Element).outerHTML !== html) return true
      const range = cell.ownerDocument.createRange()
      range.selectNodeContents(cell)
      const now = captureRangeIdentity(range)
      return now.size !== identity.size || [...identity].some(node => !now.has(node))
    })) return false
    return this.deleteSelection()
  }

  private clipboardMatrix(html: string, plain: string, target: HTMLTableCellElement) {
    const wholeCells = this.hasCellSelection || $.selectedElement === target
    if(html) {
      const {fragment} = this.editor.parseHTMLFragment(html, true)
      const table = Array.from(fragment.querySelectorAll<HTMLTableElement>("table:not([is])")).find(candidate => {
        for(let ancestor = candidate.parentNode; ancestor; ancestor = ancestor.parentNode) {
          if(isAtomicEditingElement(ancestor, this.editor.schema)) return false
        }
        return true
      })
      if(table) {
        const map = buildTableMap(table)
        const contents = new Map(map.placements.map(({cell}) => [cell, Array.from(cell.childNodes)]))
        return map.matrix.map(row => Array.from({length: map.width}, (_, column) => {
          const cell = row[column]?.cell
          return cell ? contents.get(cell) ?? [] : []
        }))
      }
      if(fragment.childNodes.length) return wholeCells ? [[Array.from(fragment.childNodes)]] : null
    }
    // A caret or text range only targets cells when the clipboard contains a grid.
    if(!wholeCells && !plain.includes("\t")) return null
    const ownerDocument = getInertDocument(document)
    return plain.split(/\r?\n/).map(row => row.split("\t").map(text => [ownerDocument.createTextNode(text)] as Node[]))
  }

  private ensureSize(table: HTMLTableElement, rows: number, columns: number) {
    let map = this.normalizeTable(table)
    if(map.limited) return null
    if(Math.max(rows, map.rows.length) * Math.max(columns, map.width) > maximumTableMapSlots) return null
    while(map.rows.length < rows) {
      const last = map.rows.at(-1)!
      const row = document.createElement("tr")
      for(let column = 0; column < Math.max(columns, map.width); column++) row.append(newCellForRow(row, map.matrix.at(-1)?.[column]?.cell))
      last.after(row)
      map = this.normalizeTable(table)
      if(map.limited) return null
    }
    while(map.width < columns) {
      map.rows.forEach((row, rowIndex) => row.append(newCellForRow(row, map.matrix[rowIndex]?.at(-1)?.cell)))
      map = this.normalizeTable(table)
      if(map.limited) return null
    }
    return map
  }

  private pasteMatrix(matrix: Node[][][]) {
    const table = this.selectedTable
    if(!table || !matrix.length || !matrix.some(row => row.length)) return false
    if(matrix.some(row => row.some(content => !this.editor.schema.allowsPlacement("td", content)))) return false
    let map = buildTableMap(table)
    const target = this.pasteTargetCell
    const placement = target && placementForCell(map, target)
    const rectangle = this.cellRectangle(map) ?? (placement ? completeCellRectangle(map, placement, placement) : null)
    if(!rectangle) return false
    const sourceRows = matrix.length
    const sourceColumns = Math.max(...matrix.map(row => row.length))
    const targetRows = this.hasCellSelection ? Math.max(sourceRows, rectangle.bottom - rectangle.top + 1) : sourceRows
    const targetColumns = this.hasCellSelection ? Math.max(sourceColumns, rectangle.right - rectangle.left + 1) : sourceColumns
    // Two policies cannot share one cell. Refuse an incompatible grid
    // before growing the table or overwriting any earlier destination.
    if(matrix.some(row => row.some(nodes => nodes.some(isDistributionCarrier)))) {
      for(const {cell, row, column, rowSpan, columnSpan} of map.placements) {
        const top = Math.max(row - rectangle.top, 0), left = Math.max(column - rectangle.left, 0)
        if(row + rowSpan <= rectangle.top || column + columnSpan <= rectangle.left
          || top >= targetRows || left >= targetColumns) continue
        const incoming = matrix[top % sourceRows][left % sourceColumns]?.find(isDistributionCarrier)
        if(!incoming) continue
        const current = distributionInstructionNode(cell)
        if(current && !current.isEqualNode(incoming)) return false
      }
    }
    const sizedMap = this.ensureSize(table, rectangle.top + targetRows, rectangle.left + targetColumns)
    if(!sizedMap) return false
    map = sizedMap
    const changed = new Set<HTMLTableCellElement>()
    // Keep references across cells together while rebasing each repeated copy.
    const inert = getInertDocument(table)
    const staged = (source: Node[]) => source.map(node => cloneWithoutEditorMarkers(node, true, {inert: true}))
    const remap = (fragment: DocumentFragment) => remapPastedAuthoredIds(fragment, table.ownerDocument, undefined, this.editor.features.widget.isWidget)
    for(let top = 0; top < targetRows; top += sourceRows) {
      for(let left = 0; left < targetColumns; left += sourceColumns) {
        const fragment = inert.createDocumentFragment()
        const placements: {target: HTMLTableCellElement, nodes: Node[]}[] = []
        const seen = new Set<Node[]>()
        const repeated: {target: HTMLTableCellElement, source: Node[]}[] = []
        for(let row = top; row < Math.min(top + sourceRows, targetRows); row++) {
          for(let column = left; column < Math.min(left + sourceColumns, targetColumns); column++) {
            const target = map.matrix[rectangle.top + row]?.[rectangle.left + column]?.cell
            if(!target || changed.has(target)) continue
            changed.add(target)
            const source = matrix[row - top]?.[column - left] ?? []
            if(seen.has(source)) {
              // A spanning source cell repeats in the grid. Rebase each
              // extra copy independently after inserting the first one.
              repeated.push({target, source})
            }
            else {
              seen.add(source)
              const nodes = staged(source)
              fragment.append(...nodes)
              placements.push({target, nodes})
            }
          }
        }
        remap(fragment)
        for(const {target, nodes} of placements) replaceCellContents(target, nodes)
        for(const {target, source} of repeated) {
          fragment.replaceChildren(...staged(source))
          remap(fragment)
          replaceCellContents(target, Array.from(fragment.childNodes))
        }
      }
    }
    const first = map.matrix[rectangle.top]?.[rectangle.left]?.cell
    const last = map.matrix[rectangle.top + targetRows - 1]?.[rectangle.left + targetColumns - 1]?.cell
    if(first && last) this.selectCells(first, last)
    return true
  }

  /** Missing clipboard capabilities return false; supported API failures are
   * deliberately propagated without changing the selected cells. */
  async paste(insertContent?: (html: string, plain: string, stillCurrent: () => boolean) => Promise<boolean>) {
    const target = this.pasteTargetCell
    if(!this.isEnabled || !target || !navigator.clipboard?.read) return false
    const table = this.selectedTable
    if(!this.editableTable(table)) return false
    const anchor = this.anchorCell
    const focus = this.focusCell
    const selection = document.getSelection()
    const endpoints = selection && [selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset]
    const selected = this.selectedCells
    const tableRange = table.ownerDocument.createRange()
    tableRange.selectNodeContents(table)
    const identity = captureRangeIdentity(tableRange)
    const htmlBefore = (cloneWithoutEditorMarkers(table, true, {inert: true}) as Element).outerHTML
    const lifecycle = this.clipboardLifecycle
    const stillCurrent = () => {
      if(!this.isEnabled || lifecycle !== this.clipboardLifecycle || !this.editableTable(table)
        || this.anchorCell !== anchor || this.focusCell !== focus
        || this.selectedTable !== table || this.pasteTargetCell !== target) return false
      const currentSelection = document.getSelection()
      if(!this.hasCellSelection && (!currentSelection || !endpoints
        || currentSelection.anchorNode !== endpoints[0] || currentSelection.anchorOffset !== endpoints[1]
        || currentSelection.focusNode !== endpoints[2] || currentSelection.focusOffset !== endpoints[3])) return false
      const current = this.selectedCells
      if(current.length !== selected.length || current.some((cell, index) => cell !== selected[index])) return false
      if((cloneWithoutEditorMarkers(table, true, {inert: true}) as Element).outerHTML !== htmlBefore) return false
      const range = table.ownerDocument.createRange()
      range.selectNodeContents(table)
      const currentIdentity = captureRangeIdentity(range)
      return currentIdentity.size === identity.size && [...identity].every(node => currentIdentity.has(node))
    }
    const items = await navigator.clipboard.read()
    const html = await clipboardText(items, "text/html") ?? ""
    if(!stillCurrent()) return false
    const plain = await clipboardText(items, "text/plain") ?? ""
    if(!stillCurrent() || !html && !plain) return false
    const matrix = this.clipboardMatrix(html, plain, target)
    return matrix ? this.pasteMatrix(matrix) : insertContent?.(html, plain, stillCurrent) ?? false
  }

  handlePaste(event: ClipboardEvent | InputEvent, data: DataTransfer | null) {
    const target = this.pasteTargetCell
    if(!this.isEnabled || event.defaultPrevented || isAppendixInteraction(event) || !target || !data) return
    const {html, text: plain} = clipboardTransferContent(data)
    if(!html && !plain) return
    const matrix = this.clipboardMatrix(html, plain, target)
    if(!matrix) return
    event.preventDefault()
    event.stopImmediatePropagation()
    this.pasteMatrix(matrix)
  }

  private textEntryCell() {
    const cell = this.selectedCells[0]
    return cell && this.editableTable(tableForNode(cell)) && !cell.closest('[contenteditable="false"]')
      && this.editor.allows("edit", cell) && Array.from(cell.querySelectorAll("*")).every(element => this.editor.allows("edit", element))
      ? cell : null
  }

  private startCellComposition(event: CompositionEvent) {
    this.initialCompositionCell = null
    if(event.defaultPrevented || !this.hasCellSelection) return
    const cell = this.textEntryCell()
    if(!cell) { event.preventDefault(); return }
    // Give native composition the replacement range before the browser
    // creates its non-cancelable composition updates.
    const reversed = this.anchorCell !== cell
    this.clearCellSelection(false)
    if(reversed) this.initialCompositionCell = cell
    const policy = distributionInstructionNode(cell)
    if(policy && policy !== cell.lastChild) cell.append(policy)
    $.selectRange(cell, 0, cell, cell.childNodes.length - Number(Boolean(policy)))
    this.editor.features.selection.processSelection()
    this.editor.postSelectionPath()
  }

  private insertCellText(event: InputEvent) {
    const composing = this.initialCompositionCell
    if(composing && (!event.isComposing || event.defaultPrevented || !composing.contains($.anchor) || !composing.contains($.focus))) {
      this.initialCompositionCell = null
    }
    if(event.defaultPrevented || !this.hasCellSelection || !event.cancelable || event.isComposing || !event.data
      || !["insertText", "insertReplacementText"].includes(event.inputType)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    const cell = this.textEntryCell()
    if(!cell) return
    const endUndoGroup = this.editor.doc.beginUndoGroup()
    try {
      this.clearCellSelection(false)
      const text = cell.ownerDocument.createTextNode(event.data)
      replaceCellContents(cell, [text])
      $.move(text, text.length)
      this.editor.features.selection.processSelection()
    }
    finally { endUndoGroup() }
    this.editor.postSelectionPath()
    this.editor.postMarkState()
  }

  private resizeEdge(event: PointerEvent, cell: HTMLTableCellElement): TableResizeEdge | null {
    const table = tableForNode(cell)
    if(!table || !this.canResize(table)) return null
    const map = buildTableMap(table)
    const placement = placementForCell(map, cell)
    if(!placement) return null
    const rect = cell.getBoundingClientRect()
    if(Math.abs(event.clientX - rect.right) <= 5) return {table, column: placement.column + placement.columnSpan - 1}
    if(placement.column > 0 && Math.abs(event.clientX - rect.left) <= 5) return {table, column: placement.column - 1}
    return null
  }

  private sameResizeEdge(first: TableResizeEdge | null, second: TableResizeEdge | null) {
    return Boolean(first && second && first.table === second.table && first.column === second.column)
  }

  private setResizeHover(edge: TableResizeEdge | null) {
    this.resizeHover = edge
    setPresentationState(document.body, "table-column-edge", Boolean(edge))
  }

  private startResize(edge: TableResizeEdge, startX: number) {
    if(this.resize || !edge.table.isConnected || !this.canResize(edge.table)) return false
    const map = buildTableMap(edge.table)
    if(edge.column < 0 || edge.column >= map.width) return false
    // Every intermediate width belongs to the same drag.
    const endUndoGroup = this.editor.doc.beginUndoGroup()
    try {
      const targets = map.placements.filter(placement => placement.column <= edge.column
        && placement.column + placement.columnSpan > edge.column)
      if(!targets.length) return false
      const cells = new Map<HTMLTableCellElement, CellResize>()
      let startWidth = Infinity
      for(const {cell, columnSpan} of targets) {
        const width = inlineWidthInPixels(cell) ?? (cell.getBoundingClientRect().width || 80)
        startWidth = Math.min(startWidth, width / columnSpan)
        cells.set(cell, {width, writtenStyle: cell.getAttribute("style")})
      }
      const native = document.getSelection()
      const selection = native?.anchorNode && native.focusNode ? {
        anchor: {node: native.anchorNode, offset: native.anchorOffset},
        focus: {node: native.focusNode, offset: native.focusOffset},
      } : null
      setPresentationState(document.body, "table-column-resize")
      this.resize = {table: edge.table, column: edge.column, cells, startX, startWidth, endUndoGroup, selection}
      return true
    }
    finally {
      if(!this.resize) endUndoGroup()
    }
  }

  deferResizeMutationWork(records: MutationRecord[], work: "checkContent" | "refreshMarks", run: () => void) {
    const resize = this.resize
    if(!resize || work === "refreshMarks" && !this.resizeSelectionIsStable() || !this.isResizeStyleBatch(records)) return false
    resize[work] = run
    return true
  }

  /** Only suppress observer work for the exact writes the current drag made. */
  isResizeStyleBatch(records: MutationRecord[]) {
    const resize = this.resize
    return Boolean(resize && !resize.ending && records.every(record => {
      if(record.attributeName === "style" && !record.attributeNamespace && record.target instanceof Element) {
        const style = this.resizeStyleFor(record.target)
        if(style && style.previousStyle === record.oldValue && style.writtenStyle === record.target.getAttribute("style")) return true
      }
      return !document.head.contains(record.target) && !isAuthoredMutation(record)
    }))
  }

  private resizeStyleFor(element: Element) {
    const resize = this.resize
    return resize && (element === resize.table ? resize.tableStyle
      : element instanceof HTMLTableCellElement ? resize.cells.get(element) : undefined)
  }

  private resizeSelectionIsStable() {
    const selection = this.resize?.selection
    if(!selection) return false
    const native = document.getSelection()
    return Boolean(native && !this.editor.isEditingLocked && !this.hasCellSelection
      && !this.editor.features.selection.isCaptureSelection && !this.editor.features.selection.selectedSectionElement
      && selection.anchor.node.isConnected && selection.focus.node.isConnected
      && native.anchorNode === selection.anchor.node && native.anchorOffset === selection.anchor.offset
      && native.focusNode === selection.focus.node && native.focusOffset === selection.focus.offset)
  }

  /** Native layout can report the same range repeatedly during a resize.
   * Accept a real caret move, then use it as the next comparison point. */
  keepsNativeSelectionDuringResize() {
    const resize = this.resize
    if(!resize || resize.ending) return false
    if(this.resizeSelectionIsStable()) return true
    const native = document.getSelection()
    if(native?.isCollapsed && native.anchorNode?.isConnected && native.focusNode?.isConnected
      && tableForNode(native.anchorNode) === resize.table && tableForNode(native.focusNode) === resize.table) {
      resize.selection = {
        anchor: {node: native.anchorNode, offset: native.anchorOffset},
        focus: {node: native.focusNode, offset: native.focusOffset},
      }
    }
    return false
  }

  keepsSelectionDuringResize(transaction: Transaction) {
    const resize = this.resize
    if(!resize || !this.resizeSelectionIsStable()) return false
    return this.editor.doc.isLocalStyleOnlySync(transaction, element => {
      const style = this.resizeStyleFor(element)
      return Boolean(style && !style.externallyStyled && style.writtenStyle === element.getAttribute("style"))
    })
  }

  ownsCellPress(pointerId: number | undefined, focus: Node) {
    return this.dragPointerId === pointerId && this.pendingCell?.contains(focus)
  }

  private captureTextDragAnchor() {
    if(this.textDragAnchor || !this.pendingCell || !this.editor.features.selection.isInDragSelection) return
    const node = $.anchor
    if(node && cellForNode(node) === this.pendingCell && $.isTextSelection) {
      this.textDragAnchor = {node, offset: $.anchorOffset}
    }
  }

  private restoreTextDragSelection(restoreCaret = true) {
    const point = this.textDragAnchor
    const origin = this.pendingCell
    if(!point || !origin || !point.node.isConnected || cellForNode(point.node) !== origin) return false
    const maximumOffset = point.node instanceof Text ? point.node.length : point.node.childNodes.length
    if(point.offset < 0 || point.offset > maximumOffset) return false

    this.anchorCell = null
    this.focusCell = null
    this.pointerSelecting = false
    this.clearCellMarkers()
    // Returning to text dragging lets the selection feature restore both
    // endpoints later in this pointermove. Publishing a collapsed caret here
    // would briefly switch the host toolbox and mark controls.
    if(restoreCaret) {
      $.selectRange(point.node, point.offset)
      this.editor.features.selection.processSelection(true)
      this.editor.postSelectionPath()
    }
    return true
  }

  private edgeCellAtPoint(table: HTMLTableElement, x: number, y: number) {
    let closest: {cell: HTMLTableCellElement, distance: number} | null = null
    for(const {cell} of buildTableMap(table).placements) {
      const rect = cell.getBoundingClientRect()
      const horizontalDistance = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0
      const verticalDistance = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0
      const distance = horizontalDistance ** 2 + verticalDistance ** 2
      if(!closest || distance < closest.distance) closest = {cell, distance}
    }
    return closest?.cell ?? null
  }

  /** An ordinary pointer move and a scroll under a stationary pointer use
   * the same cell boundaries. Return false to hand back a text selection. */
  extendCellDrag(event: PointerEvent, target: Node | null) {
    const origin = this.pendingCell
    if(!origin || event.pointerId !== this.dragPointerId) return false
    if(!origin.isConnected) {
      this.clearCellSelection()
      return false
    }
    const rect = origin.getBoundingClientRect()
    const insideOrigin = rect.right > rect.left || rect.bottom > rect.top
      ? rect.left <= event.clientX && event.clientX <= rect.right && rect.top <= event.clientY && event.clientY <= rect.bottom
      : origin.contains(target)
    if(insideOrigin) {
      if(!this.pointerSelecting || this.restoreTextDragSelection(false)) return false
      if(this.anchorCell !== origin || this.focusCell !== origin) this.selectCells(origin)
      return true
    }
    const cell = cellForNode(target)
    const table = tableForNode(origin)
    const tableRect = table?.getBoundingClientRect()
    const hasTableBox = Boolean(tableRect && (tableRect.right > tableRect.left || tableRect.bottom > tableRect.top))
    const pointInsideTable = !hasTableBox || Boolean(tableRect
      && tableRect.left <= event.clientX && event.clientX <= tableRect.right
      && tableRect.top <= event.clientY && event.clientY <= tableRect.bottom)
    const focus = pointInsideTable && cell && tableForNode(cell) === table
      ? cell : table ? this.edgeCellAtPoint(table, event.clientX, event.clientY) ?? origin : origin
    this.pointerSelecting = true
    if(this.anchorCell !== origin || this.focusCell !== focus) this.selectCells(origin, focus)
    return true
  }

  private updatePendingResize(event: PointerEvent) {
    const pending = this.pendingResize
    if(!pending) return false
    const horizontalDistance = Math.abs(event.clientX - pending.startX)
    const verticalDistance = Math.abs(event.clientY - pending.startY)
    if(horizontalDistance < resizeDragThreshold && verticalDistance < resizeDragThreshold) return false
    this.pendingResize = null
    if(horizontalDistance < resizeDragThreshold || horizontalDistance < verticalDistance) {
      this.setResizeHover(null)
      return false
    }

    this.restoreTextDragSelection()
    this.pendingCell = null
    this.pointerSelecting = false
    this.textDragAnchor = null
    this.editor.features.selection.isInDragSelection = false
    this.setResizeHover(null)
    return this.startResize(pending.edge, pending.startX) && this.updateResize(event)
  }

  private updateResize(event: PointerEvent) {
    const resize = this.resize
    if(!resize || resize.ending) return false
    if(!this.editableTable(resize.table) || [...resize.cells.keys()].some(cell => tableForNode(cell) !== resize.table)) {
      this.stopResize()
      return false
    }
    this.pendingResizeX = event.clientX
    if(this.resizeFrame === null) this.resizeFrame = requestAnimationFrame(() => {
      this.resizeFrame = null
      if(!this.applyPendingResize() && this.resize) this.stopResize()
    })
    return true
  }

  private defaultFixedLayout(table: HTMLTableElement) {
    if(table.style.tableLayout || getComputedStyle(table).tableLayout !== "fixed") return false
    // The low-priority editor rule probes whether the fixed layout is the
    // default. Authored table-layout declarations retain their cascade.
    setPresentationState(table, "table-resize-auto-layout")
    try { return getComputedStyle(table).tableLayout === "auto" }
    finally { clearPresentationState(table, "table-resize-auto-layout") }
  }

  private applyPendingResize() {
    const resize = this.resize
    const clientX = this.pendingResizeX
    this.pendingResizeX = null
    if(!resize || resize.ending || clientX === null) return false
    const {table, cells} = resize
    const targets = [...cells.keys()]
    if(!this.editableTable(table) || !this.canResize(table) || targets.some(cell => tableForNode(cell) !== table)) return false
    if(!resize.checkedLayout) {
      resize.checkedLayout = true
      const firstRow = table.rows[0]
      const widthCell = targets.find(cell => cell.parentElement === firstRow)
      // Fixed layout takes cell widths from the first row. Use auto layout
      // when that row cannot size this column independently.
      if(widthCell?.colSpan !== 1 && targets.some(cell => cell.colSpan === 1) && this.defaultFixedLayout(table)) {
        const previousStyle = table.getAttribute("style")
        table.style.tableLayout = "auto"
        resize.tableStyle = {previousStyle, writtenStyle: table.getAttribute("style")}
      }
    }
    const delta = Math.max(24, resize.startWidth + clientX - resize.startX) - resize.startWidth
    for(const [cell, state] of resize.cells) {
      const width = `${Math.round(Math.max(24, state.width + delta))}px`
      if(cell.style.width === width && !cell.style.getPropertyPriority("width")) continue
      state.previousStyle = cell.getAttribute("style")
      if(state.previousStyle !== state.writtenStyle) state.externallyStyled = true
      cell.style.width = width
      state.writtenStyle = cell.getAttribute("style")
    }
    return true
  }

  private stopResize() {
    const resize = this.resize
    if(!resize || resize.ending) return
    if(this.resizeFrame !== null) cancelAnimationFrame(this.resizeFrame)
    this.resizeFrame = null
    this.applyPendingResize()
    const {endUndoGroup, checkContent, refreshMarks} = resize
    // Keep recognizing the final style-only sync while the undo group closes.
    resize.ending = true
    try {
      clearPresentationState(document.body, "table-column-resize")
      checkContent?.()
    }
    finally {
      try { endUndoGroup() }
      finally { this.resize = null }
    }
    if(refreshMarks) refreshMarks()
    else this.editor.postSelectionPath()
  }

  private clearPointerDrag() {
    const grip = this.touchResizeGrip
    const pointerId = this.dragPointerId
    this.touchResizeGrip = null
    this.dragPointerId = null
    this.pendingCell = null
    this.pointerSelecting = false
    this.textDragAnchor = null
    this.pendingResize = null
    if(grip && pointerId !== null) {
      if(grip.hasPointerCapture?.(pointerId)) grip.releasePointerCapture(pointerId)
      if(this.gapOverlay) this.scheduleGaps()
    }
  }

  private endPointerDrag() {
    this.clearPointerDrag()
    this.stopResize()
    this.setResizeHover(null)
  }

  finishResize = () => {
    this.hoverSplitTable(false)
    this.endPointerDrag()
    this.editor.features.selection.isInDragSelection = false
  }

  private cellEdgePoint(cell: HTMLTableCellElement, end: boolean) {
    const hasLayout = (node: Node) => nodeEdgeRect(node, end ? "last" : "first").height > 0
    const boundary = (node: Node): SelectionPoint | null => {
      if(node instanceof Text) {
        if(!node.length || !hasLayout(node)) return null
        return {node, offset: end ? node.length : 0}
      }
      if(!(node instanceof Element) || isOutOfFlow(node)) return null
      const style = getComputedStyle(node)
      if(style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return null
      if(node !== cell && (node.matches("br, table, [contenteditable=false]")
        || isAtomicEditingElement(node, this.editor.schema))) {
        if(!hasLayout(node)) return null
        const parent = node.parentNode!
        const index = Array.from(parent.childNodes).indexOf(node)
        return {node: parent, offset: index + (end && node.localName !== "br" ? 1 : 0)}
      }
      const children = Array.from(node.childNodes)
      if(end) children.reverse()
      for(const child of children) {
        const point = boundary(child)
        if(point) return point
      }
      if(node === cell || (style.display !== "inline" && hasLayout(node))) {
        return {node, offset: end ? node.childNodes.length : 0}
      }
      return null
    }
    return boundary(cell)
  }

  private navigateCaretVertically(event: KeyboardEvent) {
    const selection = document.getSelection()
    if(event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey
      || !selection?.isCollapsed || !selection.anchorNode) return false
    if(typeof Range.prototype.getClientRects !== "function" || typeof Range.prototype.getBoundingClientRect !== "function") return false
    const {anchorNode, anchorOffset} = selection
    const cell = this.pasteTargetCell
    if(!cell || !cell.contains(anchorNode) || cell.closest('[contenteditable="false"]')
      || atomicEditingContainer(anchorNode, this.editor.schema)) return false
    const table = tableForNode(cell)
    if(!table) return false
    const map = buildTableMap(table)
    const current = placementForCell(map, cell)
    if(!current || map.limited) return false
    const down = event.key === "ArrowDown"
    const neighbors = map.matrix[down ? current.row + current.rowSpan : current.row - 1]
      ?.slice(current.column, current.column + current.columnSpan)
    if(!neighbors?.length) return false
    const edge = this.cellEdgePoint(cell, down)
    if(!edge) return false
    const caret = caretRect(anchorNode, anchorOffset)
    const edgeRect = caretRect(edge.node, edge.offset)
    // Inline formatting can change the rect height on one line. The caret
    // and the edge should share vertical space even when their tops differ.
    if(caret.bottom <= edgeRect.top || caret.top >= edgeRect.bottom) return false
    const candidates = [...new Set(neighbors.flatMap(placement => placement ? [placement.cell] : []))]
    const target = candidates.find(candidate => {
      const rect = candidate.getBoundingClientRect()
      return caret.left >= rect.left && caret.left < rect.right
    }) ?? candidates[0]
    if(!target?.isConnected || tableForNode(target) !== table || target.closest('[contenteditable="false"]')) return false
    const destination = this.cellEdgePoint(target, !down)
    if(!destination) return false
    const targetRect = target.getBoundingClientRect()
    if(!targetRect.width || !targetRect.height) return false
    const line = caretRect(destination.node, destination.offset)
    const x = Math.max(targetRect.left + 1, Math.min(caret.left, targetRect.right - 1))
    const y = line.top + line.height / 2
    const legacyHit = typeof document.caretPositionFromPoint !== "function" ? document.caretRangeFromPoint?.(x, y) : null
    const hit = legacyHit ? {node: legacyHit.startContainer, offset: legacyHit.startOffset}
      : typeof document.caretPositionFromPoint === "function"
        ? $.pointFromCoords(x, y, target, this.editor.schema, undefined, target)
        : null
    const hitElement = hit?.node instanceof Element ? hit.node : hit?.node.parentElement
    const point = hit && cellForNode(hit.node) === target
      && !hitElement?.closest('[contenteditable="false"]')
      && !popupContentAncestor(hit.node) && !atomicEditingContainer(hit.node, this.editor.schema)
      ? hit : destination
    $.move(point.node, point.offset)
    this.editor.features.selection.processSelection()
    this.editor.postSelectionPath()
    return true
  }

  private navigateCells(event: KeyboardEvent) {
    if(!this.hasCellSelection && !event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      return this.navigateCaretVertically(event)
    }
    if(event.key === "Tab") {
      const currentCell = this.hasCellSelection ? this.focusCell : cellForNode($.anchor)
      const table = tableForNode(currentCell)
      if(!currentCell?.isConnected || !this.editableTable(table)) return false
      const map = buildTableMap(table)
      const current = placementForCell(map, currentCell)
      if(!current || map.limited) return false
      const placements = map.placements
      const index = placements.indexOf(current)
      const target = placements[index + (event.shiftKey ? -1 : 1)]?.cell
      // At either edge native Tab behavior remains available to the browser.
      if(!target?.isConnected || tableForNode(target) !== table) return false
      this.clearCellSelection(false)
      $.move(target, 0)
      this.editor.features.selection.processSelection()
      this.editor.postSelectionPath()
      return true
    }
    const keyOffsets: Record<string, [number, number]> = {
      ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1],
    }
    const offset = keyOffsets[event.key]
    if(!offset) return false
    const currentCell = this.hasCellSelection ? this.focusCell : event.shiftKey ? cellForNode($.anchor) : null
    const table = tableForNode(currentCell)
    if(!currentCell || !table) return false
    const map = buildTableMap(table)
    const current = placementForCell(map, currentCell)
    if(!current) return false
    const row = offset[0] < 0 ? current.row - 1
      : offset[0] > 0 ? current.row + current.rowSpan
        : current.row
    const column = offset[1] < 0 ? current.column - 1
      : offset[1] > 0 ? current.column + current.columnSpan
        : current.column
    if(row < 0 && event.key === "ArrowUp") {
      this.clearCellSelection(false)
      $.selectGap(table, "before")
      this.editor.features.selection.processSelection()
      this.editor.postSelectionPath()
      return true
    }
    if(row >= map.rows.length && event.key === "ArrowDown") {
      this.clearCellSelection(false)
      $.selectGap(table, "after")
      this.editor.features.selection.processSelection()
      this.editor.postSelectionPath()
      return true
    }
    const target = map.matrix[row]?.[column]?.cell
    if(!target) return false
    const anchor = event.shiftKey ? (this.hasCellSelection ? this.anchorCell! : currentCell) : target
    this.selectCells(anchor, target)
    return true
  }

  actions = {
    insertTable: ({rows, columns}: {type: "insertTable", rows: number, columns: number}) => this.insertTable(rows, columns),
    insertTableRow: ({side}: {type: "insertTableRow", side: "above" | "below"}) => this.insertRow(side),
    insertTableColumn: ({side}: {type: "insertTableColumn", side: "left" | "right"}) => this.insertColumn(side),
    mergeTableCells: ({}: {type: "mergeTableCells"}) => this.mergeCells(),
    splitTableCells: ({}: {type: "splitTableCells"}) => this.splitCells(),
    splitTable: ({}: {type: "splitTable"}) => this.splitTable(),
    hoverSplitTable: ({hovered}: {type: "hoverSplitTable", hovered: boolean}) => this.hoverSplitTable(hovered),
    addTableCaption: ({}: {type: "addTableCaption"}) => this.addCaption(),
    toggleTableCaption: ({}: {type: "toggleTableCaption"}) => this.toggleCaption(),
    toggleTableHeader: ({}: {type: "toggleTableHeader"}) => this.toggleRowGroup("thead"),
    toggleTableFooter: ({}: {type: "toggleTableFooter"}) => this.toggleRowGroup("tfoot"),
    setTableCellStyle: ({property, value}: {type: "setTableCellStyle", property: TableCellStyle, value: string}) => {
      if(!["background-color", "border-color", "border-style", "border-width"].includes(property)) {
        throw new TypeError(`Unsupported table cell style '${String(property)}'`)
      }
      this.setCellStyle(property, value)
    },
    normalizeTable: ({}: {type: "normalizeTable"}) => {
      const table = this.selectedTable
      if(!table) return false
      this.normalizeTable(table)
      return true
    },
  } as const

  captureListeners = {
    scroll: (event: Event) => {
      if(this.gapNeedsScrollRefresh) return this.scheduleGaps()
      const table = this.gapTable, overlay = this.gapOverlay
      if(!table || !overlay?.style.clipPath || this.touchResizeGrip
        || !(event.target instanceof Node) || !event.target.contains(table)) return
      // Anchors move the controls. Refresh only the visible area, without
      // measuring the rows again or rewriting any button geometry.
      const {left, top} = table.getBoundingClientRect()
      this.clipGapControls(overlay, this.gapClip(table, left, top))
    },
    contextmenu: () => { if(this.dragPointerId !== null) this.endPointerDrag() },
    pointermove: (event: PointerEvent) => {
      if(this.dragPointerId === event.pointerId && !(event.buttons & 1)) this.endPointerDrag()
    },
    pointerup: (event: PointerEvent) => {
      if(this.dragPointerId !== event.pointerId) return
      if(this.resize || this.pointerSelecting) event.preventDefault()
      this.endPointerDrag()
    },
    pointercancel: (event: PointerEvent) => {
      if(this.dragPointerId === event.pointerId) this.endPointerDrag()
    },
    lostpointercapture: (event: PointerEvent) => {
      if(this.dragPointerId === event.pointerId) this.endPointerDrag()
    },
  }

  passiveListeners = {
    pointerout: (event: PointerEvent) => {
      if(!event.relatedTarget) {
        this.hoverTable = null
        this.scheduleGaps()
      }
    },
    selectionchange: () => queueMicrotask(() => {
      this.scheduleGaps()
      if(this.anchorCell && !this.hasCellSelection) this.clearCellSelection()
    }),
  }

  activeListeners = {
    click: (event: MouseEvent) => this.insertAtGap(event),
    compositionstart: (event: CompositionEvent) => this.startCellComposition(event),
    compositionend: () => { this.initialCompositionCell = null },
    input: (event: Event) => {
      // Chromium can position the first candidate relative to the old
      // rectangle anchor even though it replaced the top-left cell.
      // Leave selection and subsequent composition updates to the IME.
      const cell = this.initialCompositionCell
      this.initialCompositionCell = null
      if(!cell?.isConnected || !(event instanceof InputEvent) || !event.isComposing || !event.data
        || event.inputType !== "insertCompositionText" || cell.textContent !== event.data) return
      const selection = document.getSelection()
      if(selection?.isCollapsed && !cell.contains(selection.anchorNode) && tableForNode(selection.anchorNode) === tableForNode(cell)) {
        selection.collapse(...textPointAtOffset(cell, event.data.length))
      }
    },
    beforeinput: (event: InputEvent) => this.insertCellText(event),
    pointerdown: (event: PointerEvent) => {
      this.initialCompositionCell = null
      if(event.button !== 0 || event.pointerType === "touch" && event.isPrimary === false) return
      if(this.dragPointerId !== null) {
        if(this.dragPointerId !== event.pointerId) return
        this.endPointerDrag()
      }
      if(event.pointerType === "touch") {
        this.touchPointerSeen = true
        this.hoverTable = null
        this.scheduleGaps()
      }
      const path = event.composedPath()
      const grip = this.touchResizeControls.find(control => path.includes(control.button))
      if(grip) {
        if(!this.gapOverlay?.hidden && this.selectedTable === grip.edge.table && this.editableTable(grip.edge.table) && this.canResize(grip.edge.table)) {
          event.preventDefault()
          event.stopImmediatePropagation()
          this.touchResizeGrip = grip.button
          this.dragPointerId = event.pointerId
          this.pendingResize = {edge: grip.edge, startX: event.clientX, startY: event.clientY}
          try { grip.button.setPointerCapture?.(event.pointerId) } catch { /* The pointer has already ended. */ }
        }
        return
      }
      if(this.gapControl(event)) {
        event.preventDefault()
        this.finishResize()
        return
      }
      // Only a resize grip owns a touch drag. A finger on the document may
      // pan across several cells before the browser cancels the pointer.
      // SelectionFeature clears the rectangle on a completed tap.
      if(event.pointerType === "touch") return
      if(popupContentAncestor(event.target instanceof Node ? event.target : null)) {
        this.setResizeHover(null)
        this.clearCellSelection(false)
        return
      }
      if(isAppendixInteraction(event)) return
      const cell = cellForNode(event.target instanceof Node ? event.target : null)
      if(!cell || modifierKeyDown(event)) {
        this.setResizeHover(null)
        this.clearCellSelection()
        return
      }
      const edge = this.resizeEdge(event, cell)
      const resizeArmed = hasPresentationState(document.body, "table-column-edge")
        && this.sameResizeEdge(edge, this.resizeHover)
      if(event.shiftKey && this.hasCellSelection && tableForNode(this.anchorCell) === tableForNode(cell)) {
        this.setResizeHover(null)
        event.preventDefault()
        event.stopImmediatePropagation()
        this.selectCells(this.anchorCell!, cell)
        this.dragPointerId = event.pointerId
        this.pendingCell = this.anchorCell
        this.pointerSelecting = true
        return
      }
      if(!resizeArmed) this.setResizeHover(null)
      this.clearCellSelection(false)
      this.dragPointerId = event.pointerId
      this.pendingCell = cell
      if(resizeArmed && edge) {
        this.pendingResize = {edge, startX: event.clientX, startY: event.clientY}
      }
    },
    pointermove: (event: PointerEvent) => {
      if(this.dragPointerId !== null && this.dragPointerId !== event.pointerId) return
      if(this.touchResizeGrip) {
        this.updateResize(event) || this.updatePendingResize(event)
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      if(isAppendixInteraction(event)) return
      if(this.updateResize(event)) {
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      const hovered = tableForNode(event.target instanceof Node ? event.target : null)
      const box = this.hoverTable?.getBoundingClientRect()
      if(event.pointerType !== "touch" && (hovered || !box || event.clientX < box.left - 32 || event.clientX > box.right + 16
        || event.clientY < box.top - 32 || event.clientY > box.bottom + 16)) this.hoverTable = hovered
      this.scheduleGaps()
      this.captureTextDragAnchor()
      if(this.updatePendingResize(event)) {
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      if(this.pendingCell) {
        if(this.extendCellDrag(event, event.target instanceof Node ? event.target : null)) {
          event.preventDefault()
          event.stopImmediatePropagation()
        }
        return
      }
      const cell = cellForNode(event.target instanceof Node ? event.target : null)
      const edge = cell && event.pointerType !== "touch" ? this.resizeEdge(event, cell) : null
      this.setResizeHover(edge)
    },
    keydown: (event: KeyboardEvent) => {
      if(isAppendixInteraction(event)) return
      if((event.key === "Backspace" || event.key === "Delete") && this.hasCellSelection) {
        event.preventDefault()
        event.stopImmediatePropagation()
        this.deleteSelection()
        return
      }
      if(event.key === "Escape" && this.pendingCell) this.endPointerDrag()
      if(event.key === "Escape" && this.hasCellSelection) {
        const cell = this.focusCell
        this.clearCellSelection(false)
        if(cell?.isConnected) $.move(cell, 0)
        this.editor.features.selection.processSelection()
        this.editor.postSelectionPath()
        return
      }
      if(!event.altKey && !modifierKeyDown(event) && this.navigateCells(event)) {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
    },
    copy: (event: ClipboardEvent) => {
      if(isAppendixInteraction(event)) return
      const content = this.clipboardFragment()
      if(!content) return
      event.preventDefault()
      event.stopImmediatePropagation()
      writeClipboardTransfer(event.clipboardData, content.html, content.plain)
    },
    cut: (event: ClipboardEvent) => {
      if(isAppendixInteraction(event)) return
      const content = this.clipboardFragment()
      if(!content) return
      event.preventDefault()
      event.stopImmediatePropagation()
      writeClipboardTransfer(event.clipboardData, content.html, content.plain)
      this.deleteSelection()
    },
  }
}
