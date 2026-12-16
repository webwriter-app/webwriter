// @vitest-environment happy-dom
import fc from "fast-check"
import {expect, it, vi} from "vitest"
import {createSelectionHarness, press} from "./features/selection.test-utils"
import {filterLiveSessionDocument, localDistributionInstruction, writeDistributionConfig} from "./distribution-dom"
import {emptyDistributionConfig} from "./distribution.js"
import {hasPresentationState} from "./presentation-state.js"
import {editorTrace, propertyOptions} from "./property.test-utils"
import {buildTableMap, completeCellRectangle} from "./table"
import {$} from "./utility"

// Each slot in a 3×3 grid holds the index of its cell's top-left corner.
// Tile the grid directly, independently of HTML parsing and the editor map.
const slots = Array.from({length: 9}, (_, i) => i)
const row = (i: number) => Math.floor(i / 3)
const column = (i: number) => i % 3
const rectangles = slots.flatMap(first => slots.filter(last => row(first) <= row(last) && column(first) <= column(last)).map(last => {
  const top = row(first), bottom = row(last), left = column(first), right = column(last)
  return {top, left, bottom, right, slots: slots.filter(i => top <= row(i) && row(i) <= bottom && left <= column(i) && column(i) <= right)}
})).sort((a, b) => a.slots.length - b.slots.length)

function tile(grid: number[]): number[][] {
  const start = grid.indexOf(-1)
  if(start < 0) return [grid]
  return rectangles.filter(box => box.slots[0] === start && box.slots.every(i => grid[i] === -1))
    .flatMap(box => tile(grid.map((id, i) => box.slots.includes(i) ? start : id)))
}
const grids = tile(slots.map(() => -1))

// Brute force the smallest rectangle covering both points that doesn't cut
// any cell in two. No expanding bounds or span arithmetic in this oracle.
function legalRectangles(grid: number[]) {
  return rectangles.filter(box => {
    const inside = new Set(box.slots.map(i => grid[i]))
    return grid.every((id, i) => inside.has(id) === box.slots.includes(i))
  })
}

function markup(grid: number[]) {
  const rows = [0, 1, 2].map(r => slots.filter(i => row(i) === r && grid[i] === i).map(i => {
    const last = grid.lastIndexOf(i)
    const width = column(last) - column(i) + 1, height = row(last) - r + 1
    const tag = r === 0 ? "th" : "td"
    const span = row(last) === 2 && height > 1 ? 0 : height
    return `<${tag} data-id="${i}" rowspan="${span}" colspan="${width}"><b>${i}</b></${tag}>`
  }).join("<!--keep-->"))
  return `<table id="grid"><tbody><tr>${rows.join("</tr><tr>")}</tr></tbody></table>`
}

function mountGrid(grid: number[]) {
  document.body.innerHTML = markup(grid)
  const cells = Array.from(document.querySelectorAll<HTMLTableCellElement>("td, th"))
  const cellAt = (i: number) => cells.find(cell => Number(cell.dataset.id) === grid[i])!
  const legal = legalRectangles(grid)
  const rectangle = (a: number, b: number) => {
    const box = legal.find(box => box.slots.includes(a) && box.slots.includes(b))!
    return {box, ids: [...new Set(box.slots.map(i => grid[i]))]}
  }
  const check = (selected: HTMLTableCellElement[], ids: number[]) => {
    expect(selected.map(cell => Number(cell.dataset.id))).toEqual(ids)
    expect(cells.filter(cell => hasPresentationState(cell, "table-cell-selected")).map(cell => Number(cell.dataset.id))).toEqual(ids)
    expect(hasPresentationState(document.body, "table-cell-selection")).toBe(ids.length > 0)
  }
  return {cells, cellAt, rectangle, check}
}

it("finds the smallest whole-cell selection for every pair of cells in every 3×3 tiling", () => {
  const body = document.implementation.createHTMLDocument("").body
  for(const grid of grids) {
    body.innerHTML = markup(grid)
    const map = buildTableMap(body.querySelector("table")!)
    const legal = legalRectangles(grid)
    expect(map.matrix.flat().map(entry => Number(entry?.cell.dataset.id))).toEqual(grid)
    for(const from of map.placements) for(const to of map.placements) {
      const a = Number(from.cell.dataset.id), b = Number(to.cell.dataset.id)
      const {top, left, bottom, right} = legal.find(box => box.slots.includes(a) && box.slots.includes(b))!
      expect(completeCellRectangle(map, from, to), `${grid} from ${a} to ${b}`).toEqual({top, left, bottom, right})
    }
  }
})

it("preserves learner visibility and the selected rows when changing table sections", editorTrace, () => {
  const {setup, teardown} = createSelectionHarness(vi)
  const {editor} = setup()
  const table = editor.features.table
  const hidden = {...emptyDistributionConfig(), view: false}
  try {
    for(const mode of ["header", "extend", "footer", "remove footer"]) for(let mask = 0; mask < 4; mask++) {
      const top = mode === "extend" ? "thead" : "tbody"
      const bottom = mode === "remove footer" ? "tfoot" : "tbody"
      document.body.innerHTML = `<table><${top}><tr><th>A</th></tr></${top}><${bottom}><tr><td>B</td></tr></${bottom}></table>`
      const grid = document.querySelector("table")!
      const [a, b] = Array.from(grid.rows, row => row.cells[0])
      if(mask & 1) writeDistributionConfig(grid.rows[0].parentElement!, hidden)
      if(mask & 2) writeDistributionConfig(grid.rows[1].parentElement!, hidden)
      editor.doc.syncFromDOM()
      editor.doc.stopCapturing()
      const header = mode === "header" || mode === "extend"
      table.selectCells(b, header ? a : b)
      const eligible = !header || mask === 0 || mask === 3
      const before = editor.toHTML(true)
      const check = () => {
        const live = new DOMParser().parseFromString(editor.toHTML(true), "text/html")
        filterLiveSessionDocument(live)
        expect(live.body.textContent, `${mode} ${mask}`).toBe((mask & 1 ? "" : "A") + (mask & 2 ? "" : "B"))
      }
      const state = table.getState()!
      const changed = header ? table.actions.toggleTableHeader({type: "toggleTableHeader"})
        : table.actions.toggleTableFooter({type: "toggleTableFooter"})
      check()
      expect(header ? state.canToggleHeader : state.canToggleFooter).toBe(eligible)
      expect(changed).toBe(eligible)
      expect(table.selectedCells.map(cell => cell.textContent)).toEqual(header ? ["A", "B"] : ["B"])
      expect(table.selectionFocusCell?.textContent).toBe(header ? "A" : "B")
      if(!eligible) {
        expect(editor.toHTML(true)).toBe(before)
        continue
      }
      expect(grid.rows[1].parentElement?.localName).toBe(header ? "thead" : mode === "footer" ? "tfoot" : "tbody")
      editor.doc.undo()
      expect(editor.toHTML(true)).toBe(before)
      check()
      editor.doc.redo()
      check()
    }
  }
  finally { teardown() }
})

it("highlights, copies and clears exactly the selected table rectangle in either direction", editorTrace, () => {
  const {setup, teardown} = createSelectionHarness(vi)
  const {editor} = setup()
  const table = editor.features.table
  try {
    fc.assert(fc.property(fc.constantFrom(...grids), fc.nat(8), fc.nat(8), (grid, a, b) => {
      const {cells, cellAt, rectangle, check} = mountGrid(grid)
      const original = document.body.innerHTML
      const {box, ids} = rectangle(a, b)
      for(const reverse of [false, true]) {
        const [from, to] = reverse ? [b, a] : [a, b]
        expect(table.selectCells(cellAt(from), cellAt(to))).toBe(true)
        check(table.selectedCells, ids)
        expect(table.selectionFocusCell).toBe(cellAt(to))
        const data = new DataTransfer()
        const event = new ClipboardEvent("copy", {clipboardData: data, bubbles: true, cancelable: true})
        document.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(true)
        const tsv = box.slots.map((i, k) => (k === 0 ? "" : column(i) === box.left ? "\n" : "\t") + grid[i]).join("")
        expect(data.getData("text/plain")).toBe(tsv)
        const copy = new DOMParser().parseFromString(data.getData("text/html"), "text/html")
        expect(Array.from(copy.querySelectorAll("td, th"), cell => Number(cell.textContent))).toEqual(ids)
        expect(document.body.innerHTML).toBe(original)
        if(!reverse) {
          press("Escape")
          expect(table.hasCellSelection).toBe(false)
          expect($.anchor).toBe(cellAt(to))
          expect(cells.some(cell => hasPresentationState(cell, "table-cell-selected"))).toBe(false)
        }
      }
      const structural = box.right - box.left === 2 || box.bottom - box.top === 2
      expect(table.deleteSelection()).toBe(true)
      for(const cell of cells) {
        const id = Number(cell.dataset.id), selected = ids.includes(id)
        expect(cell.isConnected).toBe(!(structural && selected))
        if(cell.isConnected) expect(cell.textContent).toBe(selected ? "" : String(id))
      }
      if(!structural) {
        check(table.selectedCells, ids)
        expect(table.selectionFocusCell).toBe(cellAt(a))
        expect($.anchor).toBe(cellAt(b))
      }
      table.clearCellSelection(false)
    }), {...propertyOptions(10), examples: [
      [[0, 1, 2, 3, 1, 5, 6, 7, 8], 1, 0],
      [[0, 1, 1, 0, 4, 5, 6, 4, 8], 0, 4],
    ]})
  }
  finally { teardown() }
})

it("keeps the visibility of each surviving cell when editing a rectangle", editorTrace, () => {
  const {setup, teardown} = createSelectionHarness(vi)
  const {editor} = setup()
  const table = editor.features.table
  const operation = fc.constantFrom("insertText", "insertReplacementText", "composition", "clear", "cut", "paste")
  try {
    fc.assert(fc.property(fc.constantFrom(...grids), fc.nat(8), fc.nat(8), fc.nat(511), operation, (grid, a, b, mask, command) => {
      table.clearCellSelection(false)
      const {cells, cellAt, rectangle} = mountGrid(grid)
      const {box, ids} = rectangle(a, b)
      const hidden = (id: number) => Boolean(mask & 1 << id)
      for(const cell of cells) {
        if(hidden(Number(cell.dataset.id))) writeDistributionConfig(cell, {...emptyDistributionConfig(), view: false})
      }
      editor.doc.syncFromDOM()
      const policies = cells.map(cell => localDistributionInstruction(cell)?.node)
      expect(table.selectCells(cellAt(a), cellAt(b))).toBe(true)
      const clear = command === "clear" || command === "cut"
      const remove = clear && (box.right - box.left === 2 || box.bottom - box.top === 2)
      if(command === "clear") expect(table.deleteSelection()).toBe(true)
      else if(command === "cut" || command === "paste") {
        const data = new DataTransfer()
        if(command === "paste") data.setData("text/plain", "新")
        const event = new ClipboardEvent(command, {clipboardData: data, bubbles: true, cancelable: true})
        document.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(true)
      }
      else if(command === "composition") {
        document.body.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true, cancelable: true}))
        const range = document.getSelection()!.getRangeAt(0)
        expect(range.toString()).toBe(String(ids[0]))
        // A non-cancelable IME update replaces exactly the native range.
        range.deleteContents()
        range.insertNode(document.createTextNode("新"))
        document.body.dispatchEvent(new CompositionEvent("compositionend", {bubbles: true, data: "新"}))
      }
      else {
        const event = new InputEvent("beforeinput", {inputType: command, data: "新", cancelable: true, bubbles: true})
        document.body.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(true)
      }
      editor.doc.syncFromDOM()
      const visible: string[][] = []
      for(const [i, cell] of cells.entries()) {
        const id = Number(cell.dataset.id), selected = ids.includes(id)
        expect(cell.isConnected).toBe(!(selected && remove))
        if(!cell.isConnected) continue
        const text = clear && selected ? "" : (command === "paste" ? selected : id === ids[0]) ? "新" : String(id)
        expect(cell.textContent).toBe(text)
        expect(localDistributionInstruction(cell)?.node === policies[i]).toBe(true)
        if(hidden(id)) expect(cell.lastChild === policies[i]).toBe(true)
        else visible.push([String(id), text])
      }
      const live = new DOMParser().parseFromString(editor.toHTML(true), "text/html")
      filterLiveSessionDocument(live)
      expect(Array.from(live.querySelectorAll("td, th"), cell => [cell.getAttribute("data-id"), cell.textContent])).toEqual(visible)
    }), {...propertyOptions(14), examples: [
      [slots, 4, 0, 1, "insertText"], [slots, 1, 0, 3, "composition"], [slots, 0, 4, 10, "paste"],
      [slots, 0, 4, 18, "clear"], [slots, 4, 1, 2, "cut"],
    ]})
  }
  finally { teardown() }
})

it.each(["available", "unresolved", "unsupported"])("limits table controls to the intersection of nested scrollers (anchors: %s)", async mode => {
  const {setup, teardown} = createSelectionHarness(vi)
  const css = CSS
  vi.stubGlobal("CSS", Object.assign(Object.create(css), {
    supports: (property: string, value?: string) => value === "--ww-table" ? mode !== "unsupported"
      : value === undefined ? css.supports(property) : css.supports(property, value),
  }))
  if(mode === "unresolved") {
    // The browser accepts the CSS, but cannot resolve the anchor across
    // the shadow boundary. The control layer is left with no dimensions.
    vi.stubGlobal("ResizeObserver", class extends ResizeObserver {
      constructor(private readonly callback: ResizeObserverCallback) { super(callback) }
      observe(target: Element) {
        if(target.classList.contains("◆table-gaps")) queueMicrotask(() =>
          this.callback([{target, contentRect: new DOMRect()} as ResizeObserverEntry], this))
      }
    })
  }
  const {editor} = setup()
  try {
    document.body.innerHTML = `<blockquote style="overflow:auto"><details open style="overflow:auto"><summary>Table</summary>${markup(slots)}</details></blockquote>`
    const outer = document.querySelector("blockquote")!, inner = document.querySelector("details")!
    const table = document.querySelector("table")!
    const ports = [[outer, 100, 80, 190, 130], [inner, 80, 90, 220, 100]] as const
    for(const [port, x, y, width, height] of ports) {
      port.getBoundingClientRect = () => new DOMRect(x, y, width, height)
      Object.defineProperties(port, {clientWidth: {value: width}, clientHeight: {value: height}})
    }
    let left = 120, top = 120
    table.getBoundingClientRect = () => new DOMRect(left, top, 240, 120)
    for(const [r, tr] of Array.from(table.rows).entries()) {
      tr.getBoundingClientRect = () => new DOMRect(left, top + 40 * r, 240, 40)
      for(const [c, cell] of Array.from(tr.cells).entries()) {
        cell.getBoundingClientRect = () => new DOMRect(left + 80 * c, top + 40 * r, 80, 40)
      }
    }
    const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    editor.features.table.selectCells(table.rows[0].cells[0], table.rows[1].cells[1])
    await frame()
    await frame()
    const controls = (axis: string) => Array.from(editor.appendix.querySelectorAll<HTMLButtonElement>(
      `.◆table-gaps button[data-axis="${axis}"]`))
    const rows = controls("row"), columns = controls("column")
    expect([rows.length, columns.length]).toEqual([4, 4])
    const measure = vi.spyOn(table.rows[0], "getBoundingClientRect")
    const visible = (x: number, y: number) => ports.every(([, px, py, w, h]) =>
      px <= x && x < px + w && py <= y && y < py + h)
    await fc.assert(fc.asyncProperty(fc.nat(120), fc.nat(80), async (dx, dy) => {
      left = 120 - dx
      top = 120 - dy
      inner.dispatchEvent(new Event("scroll"))
      await frame()
      expect(rows.map(button => button.inert)).toEqual(rows.map((_, i) => !visible(left - 8, top + 40 * i)))
      expect(columns.map(button => button.inert)).toEqual(columns.map((_, i) => !visible(left + 80 * i, top - 8)))
      expect(editor.features.table.selectedCells).toHaveLength(4)
    }), {...propertyOptions(12), examples: [[0, 0], [12, 22], [13, 23], [120, 80], [0, 0]]})
    if(mode === "available") expect(measure).not.toHaveBeenCalled()
    else expect(measure).toHaveBeenCalled()
    document.body.append(table)
    await frame()
    await frame()
    expect([...rows, ...columns].some(button => button.inert)).toBe(false)
    expect(rows[0].parentElement!.style.clipPath).toBe("")
  }
  finally { teardown(); vi.unstubAllGlobals() }
})

it("restores text on re-entry, preserves the last selection through a pan and edits only the next rectangle", editorTrace, () => {
  const {setup, teardown} = createSelectionHarness(vi)
  const {editor, feature} = setup()
  const table = editor.features.table
  const previous = Object.getOwnPropertyDescriptor(document, "caretPositionFromPoint")
  const route = fc.record({
    start: fc.nat(8), path: fc.array(fc.nat(8), {maxLength: 3}), backwards: fc.boolean(), pen: fc.boolean(),
    interrupt: fc.constantFrom("pointerup", "pointercancel", "lostpointercapture"),
    end: fc.constantFrom("pointercancel", "lostpointercapture", "buttons-released"), endInText: fc.boolean(),
  })
  try {
    let point: CaretPosition
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, value: () => point})
    fc.assert(fc.property(fc.constantFrom(...grids.filter(grid => grid[0] !== grid[8])), route, (grid, drag) => {
      const {cells, cellAt, rectangle, check} = mountGrid(grid)
      const original = document.body.innerHTML
      const a = drag.start
      const b = drag.path.find(i => grid[i] !== grid[a]) ?? (grid[a] === grid[0] ? 8 : 0)
      const startOffset = drag.backwards ? 1 : 0
      const text = (i: number) => cellAt(i).querySelector("b")!.firstChild!
      for(const cell of cells) {
        const i = Number(cell.dataset.id), last = grid.lastIndexOf(i)
        cell.getBoundingClientRect = () => new DOMRect(50 + 80 * column(i), 50 + 40 * row(i),
          80 * (column(last) - column(i) + 1), 40 * (row(last) - row(i) + 1))
      }
      const owner = drag.pen ? "pen" : "mouse", other = drag.pen ? "mouse" : "pen"
      let touchStart = a
      const pointer = (type: string, i: number, pointerType: "mouse" | "pen" | "touch" = owner) => {
        const offset = type === "pointerdown" || pointerType === "touch" ? startOffset : 1 - startOffset
        const cell = cellAt(i)
        point = {offsetNode: text(i), offset, getClientRect: cell.getBoundingClientRect}
        // Mouse and pen drags capture on BODY. A touch contact has
        // implicit capture on its starting cell, regardless of coordinates.
        if(pointerType === "touch" && type === "pointerdown") touchStart = i
        const target = pointerType === "touch" ? cellAt(touchStart) : type === "pointerdown" ? cell : document.body
        target.dispatchEvent(new PointerEvent(type === "buttons-released" ? "pointermove" : type, {
          bubbles: true, cancelable: true, pointerId: {mouse: 1, pen: 2, touch: 3}[pointerType], pointerType,
          isPrimary: true, buttons: type === "pointerdown" || type === "pointermove" ? 1 : 0,
          clientX: 70 + 80 * column(i) + 40 * offset, clientY: 70 + 40 * row(i),
        }))
      }
      const verify = (i: number) => {
        if(grid[i] === grid[a]) {
          check(table.selectedCells, [])
          expect($.anchor).toBe(text(a))
          expect($.focus).toBe(text(a))
          expect([$.anchorOffset, $.focusOffset]).toEqual([startOffset, 1 - startOffset])
        }
        else {
          check(table.selectedCells, rectangle(a, i).ids)
          expect(table.selectionFocusCell).toBe(cellAt(i))
        }
      }
      pointer("pointerdown", a)
      pointer("pointermove", a)
      verify(a)
      pointer("pointermove", b)
      verify(b)
      pointer("pointermove", a, other)
      pointer(drag.interrupt, a, other)
      expect(feature.isInDragSelection).toBe(true)
      verify(b)
      const last = drag.endInText ? a : b
      for(const i of [...drag.path, a, last]) {
        pointer("pointermove", i)
        verify(i)
      }
      const stale = drag.endInText ? b : a
      pointer(drag.end, stale)
      pointer("pointermove", stale)
      expect(feature.isInDragSelection).toBe(false)
      verify(last)
      try {
        pointer("pointerdown", a, "touch")
        verify(last)
        pointer("pointermove", b, "touch")
        verify(last)
      }
      finally { pointer("pointercancel", b, "touch") }
      verify(last)
      pointer("pointerdown", b, "touch")
      verify(last)
      pointer("pointerup", b, "touch")
      check(table.selectedCells, [])
      expect(feature.isInDragSelection).toBe(false)
      expect($.isEmpty).toBe(true)
      expect($.anchor).toBe(text(b))
      expect($.anchorOffset).toBe(startOffset)
      expect(document.body.innerHTML).toBe(original)

      const next = [...slots].reverse().find(i => grid[i] !== grid[b] && grid[i] !== grid[a]) ?? a
      pointer("pointerdown", next)
      pointer("pointermove", b)
      pointer("pointerup", b)
      const {ids} = rectangle(next, b)
      check(table.selectedCells, ids)
      const input = new InputEvent("beforeinput", {inputType: "insertText", data: "é", bubbles: true, cancelable: true})
      document.body.dispatchEvent(input)
      expect(input.defaultPrevented).toBe(true)
      check(table.selectedCells, [])
      for(const cell of cells) expect(cell.textContent).toBe(cell === cellAt(ids[0]) ? "é" : cell.dataset.id)
      expect($.anchor).toBe(cellAt(ids[0]).firstChild)
      expect($.anchorOffset).toBe(1)
    }), {...propertyOptions(8), examples: [
      [slots, {start: 0, path: [4, 7], backwards: false, pen: false, interrupt: "pointerup", end: "pointercancel", endInText: false}],
      [[0, 1, 1, 0, 4, 5, 6, 4, 8], {start: 7, path: [3, 5], backwards: true, pen: true, interrupt: "pointercancel", end: "buttons-released", endInText: true}],
      [slots, {start: 1, path: [2], backwards: false, pen: true, interrupt: "lostpointercapture", end: "lostpointercapture", endInText: false}],
    ]})
  }
  finally {
    if(previous) Object.defineProperty(document, "caretPositionFromPoint", previous)
    else Reflect.deleteProperty(document, "caretPositionFromPoint")
    teardown()
  }
})
