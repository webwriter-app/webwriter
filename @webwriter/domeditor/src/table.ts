import {clearEditorMarkerClasses} from "./utility"
import {cloneDistributionInstruction, distributionInstructionNode, isDistributionCarrier} from "./distribution-dom"
import type {ElementStyleState} from "./editor-bridge"

export const tableCellSelector = "td, th"
export const tableInternalSelector = "caption, colgroup, col, thead, tbody, tfoot, tr, td, th"

export type TableCellPlacement = {
  cell: HTMLTableCellElement
  row: number
  column: number
  rowSpan: number
  columnSpan: number
}

export type TableMap = {
  table: HTMLTableElement
  rows: HTMLTableRowElement[]
  matrix: Array<Array<TableCellPlacement | undefined>>
  placements: TableCellPlacement[]
  width: number
  limited?: boolean
}

export type TableSelectionState = {
  active: boolean
  layout?: ElementStyleState
  cellSelection: boolean
  rows: number
  columns: number
  selectedCells: number
  canMerge: boolean
  canSplit: boolean
  canSplitTable?: boolean
  hasCaption: boolean
  hasHeader: boolean
  headerActive?: boolean
  hasFooter: boolean
  canToggleHeader?: boolean
  canToggleFooter?: boolean
}

export function tableForNode(node: Node | null) {
  const element = node instanceof Element ? node : node?.parentElement
  return element?.closest("table") as HTMLTableElement | null
}

export function cellForNode(node: Node | null) {
  const element = node instanceof Element ? node : node?.parentElement
  const cell = element?.closest(tableCellSelector) as HTMLTableCellElement | null
  return cell && tableForNode(cell) ? cell : null
}

/** Rows belonging to this table in authored DOM order. Nested tables are excluded. */
export function tableRows(table: HTMLTableElement) {
  return Array.from(table.querySelectorAll<HTMLTableRowElement>("tr"))
    .filter(row => tableForNode(row) === table)
}

/** Office HTML can carry empty layout cells marked as placeholders. Remove
 * them before transfer sanitization strips the Office style declaration. */
export function stripOfficeTablePlaceholders(root: ParentNode) {
  const placeholder = /(?:^|;)\s*mso-cell-special\s*:\s*placeholder\s*(?:!\s*important\s*)?(?:;|$)/i
  const empty = (node: Node): boolean => node instanceof Text ? !node.data.trim()
    : node instanceof HTMLElement && ["p", "span", "br", "o:p"].includes(node.localName)
      && !node.matches("[id], [is], [contenteditable=false]")
      && Array.from(node.childNodes).every(empty)

  const visit = (container: ParentNode) => {
    for(const element of container.children) {
      if(!(element instanceof HTMLElement) || element.localName.includes("-") || element.hasAttribute("is")) continue
      if(element instanceof HTMLTableRowElement) {
        for(const cell of Array.from(element.cells)) {
          if(cell.colSpan === 1 && cell.rowSpan === 1 && !cell.matches("[id], [is], [headers], [scope], [contenteditable=false]")
            && placeholder.test(cell.getAttribute("style") ?? "") && Array.from(cell.childNodes).every(empty)) cell.remove()
        }
      }
      if(element instanceof HTMLTemplateElement) visit(element.content)
      visit(element)
    }
  }
  visit(root)
}

const maximumColumnSpan = 1000
export const maximumTableMapSlots = 1_000_000

function positiveSpan(cell: Element, name: "rowspan" | "colspan") {
  const value = Number.parseInt(cell.getAttribute(name) ?? "", 10)
  if(!Number.isFinite(value) || value <= 0) return 1
  // colspan is a limited unsigned integer in HTML. Read the reflected range
  // here instead of letting a raw, oversized attribute drive grid allocation.
  return name === "colspan" ? Math.min(value, maximumColumnSpan) : value
}

function effectiveRowSpan(cell: HTMLTableCellElement, available: number) {
  return cell.getAttribute("rowspan") === "0"
    ? available
    : Math.min(positiveSpan(cell, "rowspan"), available)
}

/** Builds a fresh visual occupancy map without changing the authored table. */
export function buildTableMap(table: HTMLTableElement, rows = tableRows(table)): TableMap {
  const emptyMap = (): TableMap => ({table, rows: [], matrix: [], placements: [], width: 0, limited: true})
  if(rows.length > maximumTableMapSlots) return emptyMap()
  const matrix: Array<Array<TableCellPlacement | undefined>> = rows.map(() => [])
  const placements: TableCellPlacement[] = []
  let width = 0
  let groupEnd = 0

  for(let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex]
    // A span cannot cross its row group. Find each group's end once, rather
    // than scanning all remaining rows again for every cell (including 1×1).
    if(rowIndex === groupEnd) {
      groupEnd = rowIndex + 1
      while(groupEnd < rows.length && rows[groupEnd].parentElement === row.parentElement) groupEnd++
    }
    let column = 0
    const cells = Array.from(row.children)
      .filter((child): child is HTMLTableCellElement => child.matches(tableCellSelector))
    for(const cell of cells) {
      const columnSpan = positiveSpan(cell, "colspan")
      const rowSpan = effectiveRowSpan(cell, groupEnd - rowIndex)
      while(matrix[rowIndex][column]) column++
      while(true) {
        let occupied = false
        for(let offset = 0; offset < columnSpan; offset++) {
          if(matrix[rowIndex][column + offset]) {
            occupied = true
            break
          }
        }
        if(!occupied) break
        column++
      }
      const placement = {cell, row: rowIndex, column, rowSpan, columnSpan}
      if(Math.max(width, column + columnSpan) * rows.length > maximumTableMapSlots) return emptyMap()
      placements.push(placement)
      for(let rowOffset = 0; rowOffset < rowSpan; rowOffset++) {
        for(let columnOffset = 0; columnOffset < columnSpan; columnOffset++) {
          matrix[rowIndex + rowOffset][column + columnOffset] = placement
        }
      }
      column += columnSpan
      width = Math.max(width, column)
    }
    width = Math.max(width, matrix[rowIndex].length)
  }

  return {table, rows, matrix, placements, width, limited: false}
}

export function placementForCell(map: TableMap, cell: Element | null) {
  return map.placements.find(placement => placement.cell === cell) ?? null
}

export function placementsInRectangle(
  map: TableMap,
  top: number,
  left: number,
  bottom: number,
  right: number,
) {
  return map.placements.filter(placement => (
    placement.row <= bottom
    && placement.row + placement.rowSpan - 1 >= top
    && placement.column <= right
    && placement.column + placement.columnSpan - 1 >= left
  ))
}

/** Expands a rectangle until it contains every merged cell it intersects. */
export function completeCellRectangle(map: TableMap, first: TableCellPlacement, last: TableCellPlacement) {
  let top = Math.min(first.row, last.row)
  let left = Math.min(first.column, last.column)
  let bottom = Math.max(first.row + first.rowSpan - 1, last.row + last.rowSpan - 1)
  let right = Math.max(first.column + first.columnSpan - 1, last.column + last.columnSpan - 1)
  let changed = true
  while(changed) {
    changed = false
    placementsInRectangle(map, top, left, bottom, right).forEach(placement => {
      const nextTop = Math.min(top, placement.row)
      const nextLeft = Math.min(left, placement.column)
      const nextBottom = Math.max(bottom, placement.row + placement.rowSpan - 1)
      const nextRight = Math.max(right, placement.column + placement.columnSpan - 1)
      if(nextTop !== top || nextLeft !== left || nextBottom !== bottom || nextRight !== right) changed = true
      top = nextTop
      left = nextLeft
      bottom = nextBottom
      right = nextRight
    })
  }
  return {top, left, bottom, right}
}

export function createTable(rows: number, columns: number) {
  const table = document.createElement("table")
  const body = table.createTBody()
  for(let rowIndex = 0; rowIndex < rows; rowIndex++) {
    const row = body.insertRow()
    for(let columnIndex = 0; columnIndex < columns; columnIndex++) row.insertCell()
  }
  return table
}

/** Removes editor marker classes from detached clipboard content. */
export function clearTableMarkers(root: ParentNode) {
  clearEditorMarkerClasses(root as Node)
}

export function setTableRowCellType(row: HTMLTableRowElement, tag: "td" | "th", changedCells?: Map<HTMLTableCellElement, HTMLTableCellElement>) {
  for(const cell of Array.from(row.cells)) {
    if(cell.localName === tag) continue
    const replacement = row.ownerDocument.createElement(tag)
    Array.from(cell.attributes).forEach(attribute => replacement.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value))
    replacement.append(...Array.from(cell.childNodes))
    cell.replaceWith(replacement)
    changedCells?.set(cell, replacement)
  }
}

export function copyTablePolicy(source: Element, target: Element) {
  const policy = distributionInstructionNode(source)
  if(policy) target.append(cloneDistributionInstruction(policy))
}

function rowSection(row: HTMLTableRowElement) {
  const parent = row.parentElement
  return parent?.localName === "table" ? null : parent
}

function sameSectionPolicy(first: Element | null, second: Element | null) {
  if(first === second) return true
  const a = first && distributionInstructionNode(first)
  const b = second && distributionInstructionNode(second)
  return a?.nodeType === b?.nodeType && a?.data === b?.data
}

// A table can have multiple bodies, but just one header and footer.
// Check every source section before moving even the first selected row.
export function canGroupTableRows(table: HTMLTableElement, rows: HTMLTableRowElement[], name: "thead" | "tfoot") {
  if(!rows.length) return false
  const destination = name === "thead" ? table.tHead : table.tFoot
  const sections = new Set(rows.map(rowSection))
  const reference = destination ?? rowSection(rows[0])
  for(const section of sections) if(!sameSectionPolicy(reference, section)) return false
  return true
}

/** Change the leading header rows or the final footer row. */
export function setTableRowGroups(table: HTMLTableElement, header?: number, footer?: boolean) {
  const changedCells = new Map<HTMLTableCellElement, HTMLTableCellElement>()
  if(header === undefined && footer === undefined) return changedCells
  const rows = tableRows(table)
  const first = rows[0]
  const last = rows.at(-1)
  if(!first || !last || header && !canGroupTableRows(table, rows.slice(0, header), "thead")
    || footer && !canGroupTableRows(table, [last], "tfoot")) return changedCells
  const topLevelChild = (node: Node) => {
    let child = node
    while(child.parentNode && child.parentNode !== table) child = child.parentNode
    return child.parentNode === table ? child : null
  }
  const section = (name: "thead" | "tbody" | "tfoot", relativeRow: HTMLTableRowElement, reuse = true) => {
    const source = rowSection(relativeRow)
    const existing = reuse && Array.from(table.children).find(child => child.localName === name
      && (name !== "tbody" || sameSectionPolicy(source, child)))
    if(existing) return existing
    const created = table.ownerDocument.createElement(name)
    if(source) copyTablePolicy(source, created)
    const reference = topLevelChild(relativeRow)
    if(name === "thead" && reference) table.insertBefore(created, reference)
    else if(name === "tfoot" && reference) table.insertBefore(created, reference.nextSibling)
    else {
      const footerSection = Array.from(table.children).find(child => child.localName === "tfoot")
      footerSection ? table.insertBefore(created, footerSection) : table.append(created)
    }
    return created
  }
  const bodySection = (row: HTMLTableRowElement) => {
    if(row.parentElement?.localName === "tbody") return row.parentElement
    const index = rows.indexOf(row)
    const neighbor = rows.slice(index + 1).find(candidate => candidate.parentElement?.localName === "tbody")
      ?? rows.slice(0, index).reverse().find(candidate => candidate.parentElement?.localName === "tbody")
    return neighbor?.parentElement && sameSectionPolicy(rowSection(row), neighbor.parentElement)
      ? neighbor.parentElement : section("tbody", row, !neighbor)
  }
  const moveRow = (row: HTMLTableRowElement, name: "thead" | "tbody" | "tfoot") => {
    const target = name === "tbody" ? bodySection(row) : section(name, row)
    if(row.parentElement === target) return
    const previousParent = row.parentElement
    const append = () => target.insertBefore(row, target.lastChild && isDistributionCarrier(target.lastChild) ? target.lastChild : null)
    if(name === "thead" || name === "tfoot") append()
    else {
      const index = rows.indexOf(row)
      const next = rows.slice(index + 1).find(candidate => candidate.parentElement === target)
      const previous = rows.slice(0, index).reverse().find(candidate => candidate.parentElement === target)
      if(next) target.insertBefore(row, next)
      else if(previous) previous.after(row)
      else append()
    }
    if(previousParent && previousParent !== target && /^(thead|tbody|tfoot)$/.test(previousParent.localName)
      && (!previousParent.firstChild || previousParent.firstChild === previousParent.lastChild
        && isDistributionCarrier(previousParent.firstChild))) previousParent.remove()
  }
  if(first === last) {
    const name = header ? "thead" : footer ? "tfoot" : "tbody"
    moveRow(first, name)
    setTableRowCellType(first, name === "thead" ? "th" : "td", changedCells)
  }
  else {
    if(header) {
      for(const row of rows.slice(0, header)) {
        if(row.parentElement?.localName === "thead") continue
        moveRow(row, "thead")
        setTableRowCellType(row, "th", changedCells)
      }
    }
    else if(header === 0 && table.tHead) {
      const head = table.tHead
      const body = table.ownerDocument.createElement("tbody")
      Array.from(head.attributes).forEach(attribute => body.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value))
      body.append(...Array.from(head.childNodes))
      head.replaceWith(body)
      for(const row of rows) if(row.parentElement === body) setTableRowCellType(row, "td", changedCells)
    }
    if(footer !== undefined) {
      moveRow(last, footer ? "tfoot" : "tbody")
      setTableRowCellType(last, "td", changedCells)
    }
  }
  return changedCells
}

export {setTableRowGroups as normalizeTableStructure}
