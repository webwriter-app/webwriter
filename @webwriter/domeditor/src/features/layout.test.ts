// @vitest-environment happy-dom
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest"
import {DOMEditor} from "../domeditor"
import {$, cloneWithoutEditorMarkers} from "../utility"
import {floatSideFromStyles} from "../element-styles"
import * as Y from "yjs"
import {sharedDOMBody} from "../domdoc"

let editor: DOMEditor
let floatStylesheet: HTMLStyleElement
beforeEach(() => {
  document.body.replaceChildren()
  document.body.removeAttribute("class")
  document.body.removeAttribute("style")
  floatStylesheet = document.createElement("style")
  floatStylesheet.textContent = ".ww-float-left { float: left !important } .ww-float-right { float: right !important } .ww-float-none { float: none !important }"
  document.head.append(floatStylesheet)
  editor = new DOMEditor()
  document.body.innerHTML = '<blockquote lang="de"><p style="color:red">Text</p><!--keep--><custom-card data-authored="yes"></custom-card></blockquote>'
})
afterEach(() => { editor.destroy(); floatStylesheet.remove(); vi.restoreAllMocks() })

const setFloat = (side: "far-left" | "none" | "far-right" | "left" | "right") => editor.features.layout.actions.setFloat({type: "setFloat", side})

describe("table layout from cell selections", () => {
  it.each(["caret", "cell", "rectangle"])("arranges the table and preserves cell styles from a %s", selection => {
    document.body.innerHTML = '<p>Before</p><table style="color:red"><tbody><tr><th>A</th><td>B</td></tr></tbody></table><p>After</p>'
    const table = document.querySelector("table")!, cells = Array.from(table.querySelectorAll("td, th")) as HTMLTableCellElement[]
    if(selection === "caret") $.move(cells[0].firstChild!, 1)
    else if(selection === "cell") $.selectElement(cells[0])
    else editor.features.table.selectCells(cells[0], cells[1])
    const contents = table.innerHTML
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const state = () => editor.features.table.getState()!.layout!
    expect(state().target).toMatchObject({localName: "table", canFullWidth: true})
    expect(editor.features.layout.actions.setFullWidth({type: "setFullWidth", enabled: true, topLevel: true})).toBe(true)
    expect(table.classList.contains("ww-full-width")).toBe(true)
    expect(state().target?.fullWidth).toBe(true)
    expect(editor.features.layout.actions.setFloat({type: "setFloat", side: "far-right", topLevel: true})).toBe(true)
    expect(table.classList.contains("ww-float-right")).toBe(true)
    expect(state().target?.float).toBe("far-right")
    expect(editor.features.layout.actions.setFloatSticky({type: "setFloatSticky", enabled: true, topLevel: true})).toBe(true)
    expect(table.classList.contains("ww-float-sticky")).toBe(true)
    expect(editor.features.layout.actions.moveFloat({type: "moveFloat", direction: "up", topLevel: true})).toBe(true)
    expect(document.body.firstElementChild).toBe(table)
    expect(table.innerHTML).toBe(contents)
    expect(editor.features.manipulation.styleTarget).toBe(cells[selection === "rectangle" ? 1 : 0])
    expect(editor.features.table.hasCellSelection).toBe(selection === "rectangle")
  })

  it("targets the innermost table and re-reads a replaced cell selection", () => {
    document.body.innerHTML = '<table><tbody><tr><td><table><tbody><tr><td>Nested</td></tr></tbody></table></td></tr></tbody></table>'
    const [outer, inner] = Array.from(document.querySelectorAll("table"))
    $.move(inner.querySelector("td")!.firstChild!, 1)
    expect(editor.features.layout.actions.setFloat({type: "setFloat", side: "far-right", topLevel: true})).toBe(true)
    expect(inner.classList.contains("ww-float-right")).toBe(true)
    expect(outer.hasAttribute("class")).toBe(false)
    expect(editor.features.table.getState()!.layout!.target?.float).toBe("far-right")
    const cell = inner.querySelector("td")!
    const replacement = cell.cloneNode(true) as HTMLTableCellElement
    editor.features.table.selectCells(cell)
    cell.replaceWith(replacement)
    $.move(replacement.firstChild!, 1)
    expect(editor.features.layout.actions.setFloat({type: "setFloat", side: "none", alignment: "center", topLevel: true})).toBe(true)
    expect(inner.classList.contains("ww-float-right")).toBe(false)
    expect(inner.style.marginLeft).toBe("auto")
    expect(replacement.hasAttribute("style")).toBe(false)
  })

  it("undoes and synchronizes table placement without adding cell artifacts", () => {
    document.body.innerHTML = '<table><tbody><tr><td style="color:red">Cell</td></tr></tbody></table>'
    const table = document.querySelector("table")!
    editor.features.table.selectCells(table.querySelector("td")!)
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    editor.features.layout.actions.setFloat({type: "setFloat", side: "far-right", topLevel: true})
    editor.doc.syncFromDOM()
    const floated = editor.toHTML(true)
    expect(floated).toContain("ww-float-right")
    expect(floated).toContain('<td style="color:red">Cell</td>')
    expect(floated).not.toContain("◆")
    expect(sharedDOMBody(editor.doc.doc).toString()).toContain("ww-float-right")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(floated)
  })
})

it("sets full width on eligible main-flow blocks and preserves authored content", () => {
  const target = document.querySelector<HTMLElement>("custom-card")!
  document.body.append(target)
  target.style.cssText = "display:block;max-width:200px;color:red"
  target.innerHTML = '<span>Keep</span><!--keep-->'
  editor.doc.syncFromDOM(); editor.doc.stopCapturing()
  editor.features.selection.captureElement(target)
  expect(editor.features.layout.actions.setFullWidth({type: "setFullWidth", enabled: true})).toBe(true)
  expect(target.classList.contains("ww-full-width")).toBe(true)
  expect(target.style.maxWidth).toBe("200px")
  expect(target.innerHTML).toBe('<span>Keep</span><!--keep-->')
  expect(editor.features.manipulation.getStyleState([], target, false).target).toMatchObject({fullWidth: true, canFullWidth: true})
  editor.doc.syncFromDOM()
  editor.doc.undo()
  expect(target.classList.contains("ww-full-width")).toBe(false)
  editor.doc.redo()
  expect(target.classList.contains("ww-full-width")).toBe(true)
  editor.features.selection.captureElement(target)
  expect(setFloat("far-right")).toBe(true)
  expect(target.classList.contains("ww-full-width")).toBe(false)
  expect(editor.features.layout.actions.setFullWidth({type: "setFullWidth", enabled: true})).toBe(false)
})

it("does not apply full width inside arbitrary containers", () => {
  document.body.innerHTML = '<blockquote><p>Nested</p></blockquote>'
  const target = document.querySelector("p")!
  editor.features.selection.captureElement(target)
  expect(editor.features.layout.actions.setFullWidth({type: "setFullWidth", enabled: true})).toBe(false)
  expect(target.classList.contains("ww-full-width")).toBe(false)
})

it("rejects wide placement when the document viewport clips its content", () => {
  document.body.innerHTML = '<main role="document" style="overflow:hidden"><p>Target</p></main>'
  const target = document.querySelector("p")!
  editor.features.selection.captureElement(target)
  expect(editor.features.layout.actions.setFullWidth({type: "setFullWidth", enabled: true})).toBe(false)
  expect(target.classList.contains("ww-full-width")).toBe(false)
})

it("allows widening a widget containing local floats without changing its content", () => {
  document.body.innerHTML = '<custom-card style="display:block"><aside style="float:right;width:240px">Local</aside><!--keep--></custom-card>'
  const widget = document.querySelector<HTMLElement>("custom-card")!
  const content = widget.innerHTML
  editor.features.selection.captureElement(widget)
  expect(editor.features.layout.actions.setFullWidth({type: "setFullWidth", enabled: true})).toBe(true)
  expect(widget.innerHTML).toBe(content)
})

it("ignores local external floats when widening inside a native flow-root wrapper", () => {
  document.body.innerHTML = '<section role="document" style="display:flow-root"><p>Target</p></section><custom-card><aside style="float:right">Local</aside></custom-card>'
  const target = document.querySelector("p")!
  expect(editor.features.layout.canSetFullWidth(target)).toBe(true)
  const external = document.createElement("blockquote")
  external.style.float = "right"
  document.body.append(external)
  expect(editor.features.layout.canSetFullWidth(target)).toBe(false)
})

it("does not widen a native wrapper around a document lane", () => {
  document.body.innerHTML = '<main role="document"><blockquote style="float:right">Lane</blockquote><p>Text</p></main>'
  expect(editor.features.layout.canSetFullWidth(document.querySelector("main")!)).toBe(false)
})

it("keeps internal float resizing and removal out of document lane state", async () => {
  document.body.innerHTML = '<custom-card><aside style="float:left;width:900px">Local<!--keep--></aside></custom-card><p>Text</p>'
  const local = document.querySelector<HTMLElement>("aside")!
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1800)
  vi.spyOn(local, "getBoundingClientRect").mockImplementation(() => ({width: Number.parseFloat(local.style.width)} as DOMRect))
  const observe = () => new Promise<void>(resolve => setTimeout(resolve, 0))
  editor.features.layout.refresh()
  expect(document.body.getAttribute("style")).toBeNull()
  expect(editor.features.manipulation.floatColumnSide()).toBeNull()
  local.style.width = "1500px"
  await observe()
  expect(document.body.getAttribute("style")).toBeNull()
  expect(editor.toHTML(true)).toContain('style="float: left; width: 1500px;"')
  expect(local.innerHTML).toBe("Local<!--keep-->")
  local.remove()
  await observe()
  expect(document.body.getAttribute("style")).toBeNull()
})

it("measures a floated widget host while ignoring its larger opposite-side internal float", async () => {
  document.body.innerHTML = '<custom-card class="ww-float-right" style="width:240px"><aside style="float:left;width:900px">Local</aside></custom-card><p>Text</p>'
  const widget = document.querySelector<HTMLElement>("custom-card")!, local = widget.querySelector("aside")!
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1800)
  vi.spyOn(widget, "getBoundingClientRect").mockReturnValue({width: 240} as DOMRect)
  vi.spyOn(local, "getBoundingClientRect").mockReturnValue({width: 900} as DOMRect)
  const observe = () => new Promise<void>(resolve => setTimeout(resolve, 0))
  editor.features.layout.refresh()
  expect(editor.features.manipulation.floatColumnSide()).toBe("right")
  expect(document.body.style.getPropertyValue("--ww-two-column-explicit-width")).toBe("240px")
  expect(document.body.style.getPropertyValue("--ww-left-column-explicit-width")).toBe("")
  expect(document.body.style.getPropertyValue("--ww-right-column-explicit-width")).toBe("240px")
  local.style.width = "1500px"
  await observe()
  expect(document.body.style.getPropertyValue("--ww-two-column-explicit-width")).toBe("240px")
  widget.classList.remove("ww-float-right")
  await observe()
  expect(document.body.getAttribute("style")).toBeNull()
  expect(editor.features.manipulation.floatColumnSide()).toBeNull()
  expect(local.style.float).toBe("left")
})

it.each(["main", "article", "section"])("measures document floats directly inside native %s wrappers", tag => {
  document.body.innerHTML = `<${tag} role="document"><p style="float:left;width:180px">Lane</p><blockquote><p style="float:right;width:900px">Local</p></blockquote></${tag}>`
  const [lane, local] = Array.from(document.querySelectorAll("p"))
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1800)
  vi.spyOn(lane, "getBoundingClientRect").mockReturnValue({width: 180} as DOMRect)
  vi.spyOn(local, "getBoundingClientRect").mockReturnValue({width: 900} as DOMRect)
  editor.features.layout.refresh()
  expect(editor.features.manipulation.floatColumnSide()).toBe("left")
  expect(document.body.style.getPropertyValue("--ww-left-column-explicit-width")).toBe("180px")
  expect(document.body.style.getPropertyValue("--ww-right-column-explicit-width")).toBe("")
})

it("keeps customized built-in wrapper contents local while allowing the host in a lane", () => {
  document.body.innerHTML = '<section is="custom-card"><aside style="float:left;width:900px">Local</aside><p>Text</p></section>'
  const widget = document.querySelector("section")!, local = widget.querySelector("aside")!
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1800)
  vi.spyOn(widget, "getBoundingClientRect").mockReturnValue({width: 240} as DOMRect)
  vi.spyOn(local, "getBoundingClientRect").mockReturnValue({width: 900} as DOMRect)
  editor.features.layout.refresh()
  expect(document.body.getAttribute("style")).toBeNull()
  expect(editor.features.manipulation.floatColumnSide()).toBeNull()
  expect(editor.features.layout.canSetFullWidth(widget.querySelector("p")!)).toBe(false)
  widget.classList.add("ww-float-right")
  widget.style.width = "240px"
  editor.features.layout.refresh()
  expect(document.body.style.getPropertyValue("--ww-two-column-explicit-width")).toBe("240px")
  expect(editor.features.manipulation.floatColumnSide()).toBe("right")
})

it("tracks direct explicit size changes and clears derived widths with the column", async () => {
  document.body.innerHTML = '<blockquote class="ww-float-right">First</blockquote><blockquote class="ww-float-right">Second</blockquote><p>Text</p>'
  const [first, second] = Array.from(document.body.querySelectorAll("blockquote"))
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1800)
  const measuredWidth = (element: HTMLElement) => Number.parseFloat(element.style.getPropertyValue("--ww-float-size")) || 720
  vi.spyOn(first, "getBoundingClientRect").mockImplementation(() => ({width: measuredWidth(first)} as DOMRect))
  vi.spyOn(second, "getBoundingClientRect").mockImplementation(() => ({width: measuredWidth(second)} as DOMRect))
  const observe = () => new Promise<void>(resolve => setTimeout(resolve, 0))
  first.style.setProperty("--ww-float-size", "400px")
  await observe()
  expect(document.body.style.getPropertyValue("--ww-two-column-default-width")).toBe("")
  expect(document.body.style.getPropertyValue("--ww-two-column-explicit-width")).toBe("400px")
  second.style.setProperty("--ww-float-size", "800px")
  await observe()
  expect(document.body.style.getPropertyValue("--ww-two-column-default-width")).toBe("0px")
  expect(document.body.style.getPropertyValue("--ww-two-column-explicit-width")).toBe("800px")
  expect(editor.toHTML()).toContain("--ww-two-column-explicit-width: 800px")
  second.style.setProperty("--ww-float-size", "300px")
  await observe()
  expect(document.body.style.getPropertyValue("--ww-two-column-explicit-width")).toBe("400px")
  first.style.setProperty("--ww-float-size", "950px")
  await observe()
  expect(document.body.style.getPropertyValue("--ww-two-column-explicit-width")).toBe("950px")
  second.remove()
  await observe()
  expect(document.body.style.getPropertyValue("--ww-two-column-explicit-width")).toBe("950px")
  first.classList.remove("ww-float-right")
  await observe()
  expect(document.body.getAttribute("style")).toBeNull()
})

it("tracks each side's width independently and clears only the removed lane", () => {
  document.body.innerHTML = '<blockquote class="ww-float-left" style="width: 150px"></blockquote><blockquote class="ww-float-right" style="width: 350px"></blockquote><p>Text</p>'
  const [left, right] = Array.from(document.body.querySelectorAll("blockquote"))
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1800)
  vi.spyOn(left, "getBoundingClientRect").mockReturnValue({width: 150} as DOMRect)
  vi.spyOn(right, "getBoundingClientRect").mockReturnValue({width: 350} as DOMRect)
  editor.features.layout.refresh()
  expect(document.body.style.getPropertyValue("--ww-left-column-explicit-width")).toBe("150px")
  expect(document.body.style.getPropertyValue("--ww-right-column-explicit-width")).toBe("350px")
  left.style.width = "100%"
  editor.features.layout.refresh()
  expect(document.body.style.getPropertyValue("--ww-left-column-explicit-width")).toBe("0px")
  expect(document.body.style.getPropertyValue("--ww-left-column-default-width")).toBe("var(--ww-prose-max, 45rem)")
  expect(document.body.style.getPropertyValue("--ww-right-column-explicit-width")).toBe("350px")
  left.remove()
  editor.features.layout.refresh()
  expect(document.body.style.getPropertyValue("--ww-left-column-explicit-width")).toBe("")
  expect(document.body.style.getPropertyValue("--ww-right-column-explicit-width")).toBe("350px")
})

it("keeps one authored sticky float in the column and preserves it through undo", () => {
  document.body.innerHTML = '<blockquote class="ww-float-left">First</blockquote><blockquote class="ww-float-left">Second</blockquote><blockquote class="ww-float-right">Right</blockquote>'
  const [first, second, right] = Array.from(document.body.children)
  editor.doc.syncFromDOM(); editor.doc.stopCapturing()
  for(const element of [first, right, second]) {
    editor.features.selection.captureElement(element)
    expect(editor.features.layout.actions.setFloatSticky({type: "setFloatSticky", enabled: true})).toBe(true)
  }
  expect(first.classList.contains("ww-float-sticky")).toBe(false)
  expect(second.classList.contains("ww-float-sticky")).toBe(true)
  expect(right.classList.contains("ww-float-sticky")).toBe(false)
  editor.doc.syncFromDOM()
  expect(editor.toHTML(true)).toContain("ww-float-sticky")
  editor.doc.undo()
  expect(first.classList.contains("ww-float-sticky")).toBe(false)
  expect(second.classList.contains("ww-float-sticky")).toBe(false)
  expect(right.classList.contains("ww-float-sticky")).toBe(true)
  editor.doc.redo()
  expect(second.classList.contains("ww-float-sticky")).toBe(true)
  expect(editor.features.manipulation.setFloat(second, "none")).toBe(true)
  expect(second.classList.contains("ww-float-sticky")).toBe(false)
})

it("changes only the selected float and preserves the other column through undo", () => {
  document.body.innerHTML = '<blockquote class="ww-float-left ww-float-sticky" style="width: 120px">First<!--keep--></blockquote><custom-card style="float:right;width:80px;color:red">Second</custom-card><p>Target</p>'
  const [first, second, target] = Array.from(document.body.children) as HTMLElement[]
  editor.doc.syncFromDOM(); editor.doc.stopCapturing()
  editor.features.selection.captureElement(target)
  expect(setFloat("far-right")).toBe(true)
  expect([first, second, target].map(element => floatSideFromStyles(getComputedStyle(element).float, element.style, element.classList))).toEqual(["far-left", "far-right", "far-right"])
  expect(first.classList.contains("ww-float-sticky")).toBe(true)
  expect(first.innerHTML).toBe("First<!--keep-->")
  expect(second.style.width).toBe("80px")
  expect(second.style.color).toBe("red")
  editor.doc.syncFromDOM()
  const right = editor.toHTML(true)
  editor.doc.undo()
  expect(first.classList.contains("ww-float-left")).toBe(true)
  expect(second.style.float).toBe("right")
  expect(target.classList.contains("ww-float-right")).toBe(false)
  editor.doc.redo()
  expect(editor.toHTML(true)).toBe(right)
  expect(setFloat("far-left")).toBe(true)
  expect([first, second, target].map(element => floatSideFromStyles(getComputedStyle(element).float, element.style, element.classList))).toEqual(["far-left", "far-right", "far-left"])
})

it("pins an existing inline float and clears the pin when its float is removed", () => {
  document.body.innerHTML = '<blockquote style="float:left" data-authored="keep"><custom-card></custom-card></blockquote><p>Text</p>'
  const quote = document.querySelector("blockquote")!
  editor.features.selection.captureElement(quote)
  expect(editor.features.layout.actions.setFloatSticky({type: "setFloatSticky", enabled: true})).toBe(true)
  expect(quote.classList.contains("ww-float-left")).toBe(true)
  expect(quote.classList.contains("ww-float-sticky")).toBe(true)
  expect(quote.getAttribute("data-authored")).toBe("keep")
  expect(quote.querySelector("custom-card")).not.toBeNull()
  expect(setFloat("none")).toBe(true)
  expect(quote.classList.contains("ww-float-sticky")).toBe(false)
})

describe.each(["canvas", "slides"] as const)("%s stacking placement", mode => {
  function seed() {
    document.body.className = `ww-${mode}`
    const content = '<!--before--><p style="position:absolute; z-index:1">First</p><custom-card style="position:absolute; z-index:2"><p style="z-index:99">Inside</p><!--keep--></custom-card><svg xmlns="http://www.w3.org/2000/svg" style="position:absolute; z-index:3"><circle r="5" /></svg><blockquote style="position:absolute; z-index:4">Fourth</blockquote><p style="position:absolute; z-index:5">Last</p><style>.authored {color:red}</style><template><p>Template</p></template>'
    document.body.innerHTML = mode === "canvas" ? content : `<div class="ww-slides-viewport"><section class="ww-slide">${content}<nav class="ww-slide-directions">Directions</nav></section><section class="ww-slide"><p style="z-index:80">Other slide</p></section></div><nav class="ww-slides-navigation">Navigation</nav>`
    const root = mode === "canvas" ? document.body : document.querySelector<HTMLElement>(".ww-slide")!
    const items = Array.from(root.children).filter((item): item is HTMLElement | SVGSVGElement => !item.matches("style,template,nav"))
    return {root, items}
  }

  it.each([
    {direction: "front", expected: [1, 2, 6, 4, 5], writes: 1},
    {direction: "up", expected: [1, 2, 4, 3, 5], writes: 2},
    {direction: "down", expected: [1, 3, 2, 4, 5], writes: 2},
    {direction: "back", expected: [1, 2, 0, 4, 5], writes: 1},
  ] as const)("moves $direction with $writes style mutations and preserves DOM order", ({direction, expected, writes}) => {
    const {root, items} = seed()
    editor.doc.flushDOMChanges()
    const nodes = Array.from(root.childNodes), contents = items.map(item => item.innerHTML)
    $.selectElement(items[2])
    const observer = new MutationObserver(() => {})
    observer.observe(root, {attributes: true, subtree: true, attributeFilter: ["style"]})
    expect(editor.features.layout.actions.movePlacement({type: "movePlacement", direction})).toBe(true)
    expect(observer.takeRecords().map(record => record.target)).toHaveLength(writes)
    observer.disconnect()
    expect(items.map(item => Number(item.style.zIndex))).toEqual(expected)
    expect(Array.from(root.childNodes)).toEqual(nodes)
    expect(items.map(item => item.innerHTML)).toEqual(contents)
    expect($.selectedElement).toBe(items[2])
    expect(document.querySelector<HTMLElement>(".ww-slide + .ww-slide > p")?.style.zIndex).toBe(mode === "slides" ? "80" : undefined)
    expect(root.querySelector("style")!.hasAttribute("style")).toBe(false)
    expect(root.querySelector("template")!.hasAttribute("style")).toBe(false)
    expect(root.querySelector("nav")?.hasAttribute("style") ?? false).toBe(false)
  })

  it("starts new items in front while preserving their relative stacking and all existing peers", () => {
    const {root, items} = seed()
    editor.doc.flushDOMChanges()
    const existing = items.map(item => item.outerHTML)
    const nodes = Array.from(root.childNodes)
    const low = document.createElement("custom-card"), high = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    const style = document.createElement("style")
    style.textContent = ".authored {color: blue}"
    low.style.cssText = "position:absolute;z-index:-4"
    high.style.cssText = "position:absolute;z-index:2"
    low.innerHTML = '<span style="z-index:99">Private</span><!--keep-->'
    root.prepend(style, high, low)
    editor.features.layout.placeNewElements([style, high, low])
    expect(Number(low.style.zIndex)).toBeGreaterThan(5)
    expect(Number(high.style.zIndex)).toBeGreaterThan(Number(low.style.zIndex))
    expect(low.innerHTML).toBe('<span style="z-index:99">Private</span><!--keep-->')
    expect(items.map(item => item.outerHTML)).toEqual(existing)
    expect(Array.from(root.childNodes)).toEqual([style, high, low, ...nodes])
    expect(style.outerHTML).toBe("<style>.authored {color: blue}</style>")
    const observer = new MutationObserver(() => {})
    observer.observe(root, {attributes: true, subtree: true})
    editor.features.layout.placeNewElements([style, high, low])
    expect(observer.takeRecords()).toEqual([])
    observer.disconnect()
  })

  it("repairs duplicate indices locally while preserving auto, negative and sparse peers", () => {
    const {items} = seed()
    items.forEach((item, i) => item.style.zIndex = ["auto", "-4", "7", "7", "90"][i])
    items[2].style.setProperty("z-index", "7", "important")
    $.selectElement(items[2])
    editor.features.layout.movePlacement("up")
    expect(items.map(item => item.style.zIndex)).toEqual(["auto", "-4", "8", "7", "90"])
    expect(items[2].style.getPropertyPriority("z-index")).toBe("important")
    editor.features.layout.movePlacement("front")
    const styles = items.map(item => item.getAttribute("style"))
    editor.features.layout.movePlacement("front")
    expect(items.map(item => item.getAttribute("style"))).toEqual(styles)
  })

  it.each(["front", "up", "down", "back"] as const)("reads each eligible peer once when moving %s or projecting availability", direction => {
    const {items} = seed()
    vi.spyOn(editor.doc, "beginUndoGroup").mockReturnValue(() => {})
    const read = vi.spyOn(globalThis, "getComputedStyle")
    editor.features.layout.placeElement(items[2], direction)
    expect(read.mock.calls).toHaveLength(items.length)
    expect(new Set(read.mock.calls.map(([element]) => element))).toEqual(new Set(items))
    read.mockClear()
    editor.features.layout.getPlacementState(items[2])
    expect(read.mock.calls).toHaveLength(items.length)
    expect(new Set(read.mock.calls.map(([element]) => element))).toEqual(new Set(items))
  })

  it.each([
    {indices: [70, -20, 300, 0, 8], selected: 0, direction: "down", order: [1, 3, 0, 4, 2], writes: 2},
    {indices: [0, 0, 0, 0, 0], selected: 0, direction: "up", order: [1, 0, 2, 3, 4], writes: 1},
    {indices: [0, 0, 0, 0, 0], selected: 2, direction: "up", order: [0, 1, 3, 2, 4], writes: 2},
    {indices: [0, 0, 0, 0, 0], selected: 4, direction: "down", order: [0, 1, 2, 4, 3], writes: 1},
    {indices: [1, 0, 0, 2, 3], selected: 2, direction: "up", order: [1, 0, 2, 3, 4], writes: 1},
    {indices: [0, 1, 0, 2, 3], selected: 1, direction: "down", order: [0, 1, 2, 3, 4], writes: 1},
    {indices: [5, 1, 5, 1, 9], selected: 3, direction: "up", order: [1, 0, 3, 2, 4], writes: 2},
    {indices: [5, 1, 5, 1, 9], selected: 0, direction: "down", order: [1, 0, 3, 2, 4], writes: 2},
  ] as const)("swaps adjacent paint-order peers with gaps or ties ($indices, $selected, $direction)", ({indices, selected, direction, order, writes}) => {
    const {root, items} = seed()
    items.forEach((item, i) => item.style.zIndex = String(indices[i]))
    vi.spyOn(editor.doc, "beginUndoGroup").mockReturnValue(() => {})
    const read = vi.spyOn(globalThis, "getComputedStyle")
    const observer = new MutationObserver(() => {})
    observer.observe(root, {attributes: true, subtree: true, attributeFilter: ["style"]})
    expect(editor.features.layout.placeElement(items[selected], direction)).toBe(true)
    expect(read.mock.calls).toHaveLength(items.length)
    expect(observer.takeRecords()).toHaveLength(writes)
    observer.disconnect()
    expect([...items].sort((a, b) => Number(a.style.zIndex) - Number(b.style.zIndex)).map(item => items.indexOf(item))).toEqual(order)
  })

  it.each(["front", "up", "down", "back"] as const)("does not write styles or open an undo group at the %s boundary", direction => {
    const {items} = seed()
    const target = items[direction === "front" || direction === "up" ? 4 : 0]
    const begin = vi.spyOn(editor.doc, "beginUndoGroup")
    const styles = items.map(item => item.getAttribute("style"))
    expect(editor.features.layout.placeElement(target, direction)).toBe(true)
    expect(items.map(item => item.getAttribute("style"))).toEqual(styles)
    expect(begin).not.toHaveBeenCalled()
  })

  it.each([
    {direction: "front", bound: 2147483647, at: 4, expected: [1, 2, 5, 3, 4]},
    {direction: "back", bound: -2147483648, at: 0, expected: [2, 3, 1, 4, 5]},
  ] as const)("compacts only when moving $direction would overflow CSS's integer range", ({direction, bound, at, expected}) => {
    const {items} = seed()
    items[at].style.zIndex = String(bound)
    expect(editor.features.layout.placeElement(items[2], direction)).toBe(true)
    expect(items.map(item => Number(item.style.zIndex))).toEqual(expected)
  })

  it("projects DOM-order boundaries for auto and duplicate indices", () => {
    const {items} = seed()
    items.forEach(item => item.style.removeProperty("z-index"))
    expect(editor.features.layout.getPlacementState(items[0])).toEqual({canMoveUp: true, canMoveDown: false})
    expect(editor.features.layout.getPlacementState(items[2])).toEqual({canMoveUp: true, canMoveDown: true})
    expect(editor.features.layout.getPlacementState(items[4])).toEqual({canMoveUp: false, canMoveDown: true})
  })

  it("projects boundaries and limits commands to connected direct children", () => {
    const {root, items} = seed()
    const state = (target: Element) => editor.features.manipulation.getStyleState([], target, false).target?.placement
    expect(state(items[0])).toEqual({canMoveUp: true, canMoveDown: false})
    expect(state(items[4])).toEqual({canMoveUp: false, canMoveDown: true})
    const nested = items[1].querySelector("p")!
    expect(state(nested)).toBeUndefined()
    $.selectElement(nested)
    expect(editor.features.layout.movePlacement("front")).toBe(false)
    $.selectElement(items[2])
    items[2].remove()
    expect(editor.features.layout.getPlacementState(items[2])).toBeUndefined()
    expect(editor.features.layout.placeElement(items[2], "front")).toBe(false)
    document.getSelection()!.removeAllRanges()
    expect(editor.features.layout.movePlacement("front")).toBe(false)
    $.selectElement(root)
    expect(editor.features.layout.movePlacement("front")).toBe(false)
    $.selectElement(items[0])
    vi.spyOn(editor, "isEditingLocked", "get").mockReturnValue(true)
    expect(editor.features.layout.movePlacement("front")).toBe(false)
  })

  it("resolves the toolbox target below the current canvas or slide root", () => {
    const {items} = seed()
    const nested = items[1].querySelector("p")!
    $.move(nested.firstChild!, 2)
    expect(editor.features.manipulation.topLevelStyleTarget).toBe(items[1])
    expect(editor.features.layout.actions.movePlacement({type: "movePlacement", direction: "front", topLevel: true})).toBe(true)
    expect(items[1].style.zIndex).toBe("6")
    expect(nested.style.zIndex).toBe("99")
  })

  it("synchronizes placement, excludes markers, and undoes and redoes as one command", () => {
    const {items} = seed()
    editor.features.selection.captureElement(items[1])
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    editor.features.layout.movePlacement("front")
    const after = editor.toHTML(true)
    expect(after).not.toContain("◆")
    const remote = new Y.Doc()
    try {
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
      const html = sharedDOMBody(remote).toString()
      expect(html).toContain("z-index: 6")
      expect(html).not.toContain("◆")
    }
    finally { remote.destroy() }
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(after)
  })

  it("uses remotely changed indices and newly inserted peers on the next command", () => {
    const {root} = seed()
    editor.doc.syncFromDOM()
    const remote = new Y.Doc()
    try {
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
      const body = sharedDOMBody(remote)
      const parent = mode === "canvas" ? body : (body.get(0) as Y.XmlElement).get(0) as Y.XmlElement
      ;(parent.get(2) as Y.XmlElement).setAttribute("style", "position:absolute; z-index:100")
      Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(remote, Y.encodeStateVector(editor.doc.doc)), "remote-client")
      const current = Array.from(root.children).filter((item): item is HTMLElement | SVGSVGElement => !item.matches("style,template,nav"))
      expect(current[1].style.zIndex).toBe("100")
      const added = document.createElement("custom-added")
      added.style.zIndex = "50"
      root.append(added)
      $.selectElement(current[2])
      editor.features.layout.movePlacement("up")
      expect(current.map(item => item.style.zIndex)).toEqual(["1", "100", "4", "3", "5"])
      expect(added.style.zIndex).toBe("50")
    }
    finally { remote.destroy() }
  })
})

describe("document floats", () => {
  // Left/right use CSS math unsupported by Happy DOM; native-browser.ts checks
  // their rendered alignment and exported HTML at each document breakpoint.
  it("clears floating and centers the live top-level widget without changing its structure", () => {
    const alignment = "center"
    document.body.innerHTML = '<!--before--><custom-card class="authored ww-float-right" style="width: 12rem; margin: 7px; margin-inline: 4px 9px; color: red"><unfamiliar-node>keep</unfamiliar-node><!--inside--></custom-card><!--after--><p>next</p>'
    const target = document.querySelector<HTMLElement>("custom-card")!
    const children = Array.from(target.childNodes), siblings = Array.from(document.body.childNodes)
    editor.features.selection.captureElement(target)
    expect(editor.features.layout.actions.setFloat({type: "setFloat", side: "none", alignment, topLevel: true})).toBe(true)
    expect(target.style.marginLeft).toBe("auto")
    expect(target.style.marginRight).toBe("auto")
    expect(target.style.getPropertyValue("margin-inline")).toBe("")
    expect(target.style.marginTop).toBe("7px")
    expect(target.style.marginBottom).toBe("7px")
    expect(target.style.width).toBe("12rem")
    expect(target.style.color).toBe("red")
    expect(target.classList.contains("ww-float-right")).toBe(false)
    expect(target.classList.contains("authored")).toBe(true)
    expect(Array.from(target.childNodes)).toEqual(children)
    expect(Array.from(document.body.childNodes)).toEqual(siblings)
    expect(editor.features.selection.captureSelectedElement).toBe(target)
    expect(editor.features.manipulation.getStyleState([], target, false).target?.alignment).toBe(alignment)
  })

  it("synchronizes and serializes alignment with float removal and restores both through undo and redo", () => {
    const target = document.querySelector<HTMLElement>("p")!
    target.classList.add("ww-float-right")
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    $.move(target.firstChild!, 2)
    expect(editor.features.layout.actions.setFloat({type: "setFloat", side: "none", alignment: "center"})).toBe(true)
    editor.doc.syncFromDOM()
    const after = editor.toHTML(true)
    expect(after).toContain("margin-left: auto")
    expect(after).toContain("margin-right: auto")
    expect(after).not.toContain("◆")
    const remote = new Y.Doc()
    try {
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
      const paragraph = (sharedDOMBody(remote).get(0) as Y.XmlElement).get(0) as Y.XmlElement
      expect(paragraph.getAttribute("style")).toContain("margin-left: auto")
      expect(paragraph.getAttribute("class")).toBeUndefined()
    }
    finally { remote.destroy() }
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(after)
  })

  it("rejects alignment when the selected endpoint was removed or the command is invalid", () => {
    const target = document.querySelector("p")!
    $.move(target.firstChild!, 2)
    target.remove()
    const before = editor.toHTML(true)
    expect(editor.features.layout.actions.setFloat({type: "setFloat", side: "none", alignment: "left"})).toBe(false)
    expect(editor.features.manipulation.setFloat(document.querySelector("custom-card")!, "far-right", "left")).toBe(false)
    expect(editor.toHTML(true)).toBe(before)
  })

  it.each(["far-left", "far-right"] as const)("adds an unfloated paragraph beside a lone element placed %s", side => {
    document.body.innerHTML = '<!--before-->\n<custom-card title="Keep"><unfamiliar-node>content</unfamiliar-node></custom-card>\n<!--after-->'
    const element = document.querySelector("custom-card")!
    const nodes = Array.from(document.body.childNodes), contents = element.innerHTML
    editor.features.selection.captureElement(element)
    expect(setFloat(side)).toBe(true)
    const paragraph = document.body.lastElementChild!
    expect(paragraph.outerHTML).toBe("<p></p>")
    expect(getComputedStyle(paragraph).float || "none").toBe("none")
    expect(Array.from(document.body.childNodes).slice(0, -1)).toEqual(nodes)
    expect(element.innerHTML).toBe(contents)
    expect(editor.features.selection.captureSelectedElement).toBe(element)
    expect(setFloat(side === "far-left" ? "far-right" : "far-left")).toBe(true)
    expect(setFloat("none")).toBe(true)
    expect(document.body.children.length).toBe(2)
    expect(document.body.lastElementChild).toBe(paragraph)
  })

  it("adds a paragraph when floating the sole top-level container and preserves the inner caret", () => {
    document.body.innerHTML = '<blockquote><p>text</p></blockquote>'
    const container = document.querySelector("blockquote")!, text = container.querySelector("p")!.firstChild!
    $.move(text, 2)
    expect(editor.features.layout.actions.setFloat({type: "setFloat", side: "far-left", topLevel: true})).toBe(true)
    expect(container.classList.contains("ww-float-left")).toBe(true)
    expect(container.nextElementSibling?.outerHTML).toBe("<p></p>")
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(2)
  })

  it("synchronizes, serializes, undoes and redoes the lone element's float and new paragraph together", () => {
    document.body.innerHTML = '<p lang="de">Text</p>'
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    $.move(document.querySelector("p")!.firstChild!, 2)
    expect(setFloat("far-right")).toBe(true)
    editor.doc.syncFromDOM()
    const floated = editor.toHTML(true)
    expect(floated).toBe('<p lang="de" class="ww-float-right">Text</p><p></p>')
    const remote = new Y.Doc()
    try {
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
      expect(sharedDOMBody(remote).length).toBe(2)
      expect((sharedDOMBody(remote).get(1) as Y.XmlElement).nodeName).toBe("p")
    }
    finally { remote.destroy() }
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe('<p lang="de">Text</p>')
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(floated)
  })

  it("keeps a sole element alone when clearing placement", () => {
    document.body.innerHTML = '<p class="ww-float-left">Text</p>'
    $.move(document.querySelector("p")!.firstChild!, 2)
    expect(setFloat("none")).toBe(true)
    expect(editor.toHTML(true)).toBe("<p>Text</p>")
  })

  it("clears a stylesheet float on the added paragraph", () => {
    floatStylesheet.textContent += " p {float: right}"
    document.body.innerHTML = "<custom-card></custom-card>"
    $.selectElement(document.querySelector("custom-card")!)
    expect(setFloat("far-left")).toBe(true)
    const paragraph = document.querySelector("p")!
    expect(paragraph.classList.contains("ww-float-none")).toBe(true)
    expect(getComputedStyle(paragraph).float).toBe("none")
  })

  it("does not add a paragraph outside a sole nested float", () => {
    document.body.innerHTML = "<blockquote><p>Text</p></blockquote>"
    $.move(document.querySelector("p")!.firstChild!, 2)
    expect(setFloat("far-left")).toBe(true)
    expect(document.body.children.length).toBe(1)
    expect(document.querySelector("blockquote")!.children.length).toBe(1)
  })

  it.each(["none", "far-right"] as const)("moves the %s top-level container from an inner text selection", side => {
    document.body.innerHTML = '<blockquote><p>inner</p></blockquote><p>next</p>'
    const container = document.body.firstElementChild!
    const text = container.querySelector("p")!.firstChild!
    $.move(text, 2)
    expect(editor.features.layout.actions.setFloat({type: "setFloat", side, topLevel: true})).toBe(true)
    expect(container.classList.contains("ww-float-right")).toBe(side === "far-right")
    expect(container.firstElementChild!.classList.contains("ww-float-right")).toBe(false)
    expect(editor.features.layout.actions.moveFloat({type: "moveFloat", direction: "down", topLevel: true})).toBe(true)
    expect(document.body.lastElementChild).toBe(container)
    expect($.anchor).toBe(text)
  })

  it("rejects placement commands at a top-level gap", () => {
    $.selectGap(document.body.firstElementChild!, "before")
    expect(editor.features.layout.actions.setFloat({type: "setFloat", side: "far-right", topLevel: true})).toBe(false)
    expect(editor.features.layout.actions.moveFloat({type: "moveFloat", direction: "down", topLevel: true})).toBe(false)
  })

  it.each(["p", "custom-card"].flatMap(tag => ["none", "right"].map(float => ({tag, float}))))("moves a $tag with float $float across adjacent elements while preserving its content and selection", ({tag, float}) => {
    document.body.innerHTML = `<blockquote><p>first</p><!--keep--><${tag} style="float:${float};width:140px;color:red">moving text</${tag}><p>last</p></blockquote>`
    const parent = document.querySelector("blockquote")!, element = parent.children[1] as HTMLElement
    const comment = parent.childNodes[1], text = element.firstChild!, style = element.getAttribute("style")
    if(tag === "custom-card") editor.features.selection.captureElement(element)
    else $.move(text, 4)
    expect(editor.features.layout.actions.moveFloat({type:"moveFloat", direction:"up"})).toBe(true)
    expect(parent.firstElementChild).toBe(element)
    expect(element.getAttribute("style")).toBe(style)
    expect(parent.childNodes).toContain(comment)
    if(tag === "custom-card") expect(editor.features.selection.captureSelectedElement).toBe(element)
    else { expect($.anchor).toBe(text); expect($.anchorOffset).toBe(4) }
    expect(editor.features.layout.actions.moveFloat({type:"moveFloat", direction:"down"})).toBe(true)
    expect(parent.children[1]).toBe(element)
    expect(element.firstChild).toBe(text)
    expect(element.getAttribute("style")).toBe(style)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("keeps normal-flow moves within the current parent and rejects locked targets", () => {
    const element = document.querySelector("p")!
    $.selectElement(element)
    expect(editor.features.layout.moveFloat("up")).toBe(false)
    expect(editor.features.layout.moveFloat("down")).toBe(true)
    expect(editor.features.layout.moveFloat("down")).toBe(false)
    const locked = vi.spyOn(editor, "isEditingLocked", "get").mockReturnValue(true)
    expect(editor.features.layout.moveFloat("up")).toBe(false)
    locked.mockRestore()
    expect(element.parentElement).toBe(document.querySelector("blockquote"))
  })

  it.each(["none", "far-right"] as const)("projects current swap availability for a captured widget placed %s", side => {
    document.body.innerHTML = '<!--before-->\n<custom-card>selected</custom-card><!--between--><p>next</p>\n<!--after-->'
    const selected = document.querySelector("custom-card")!, next = document.querySelector("p")!
    editor.features.selection.captureElement(selected)
    setFloat(side)
    const state = () => editor.features.manipulation.actions.getStyleState({type: "getStyleState", topLevel: true}).target
    expect(state()).toMatchObject({canMoveUp: false, canMoveDown: true})
    expect(editor.features.layout.moveFloat("down", true)).toBe(true)
    expect(state()).toMatchObject({canMoveUp: true, canMoveDown: false})
    next.remove()
    expect(state()).toMatchObject({canMoveUp: false, canMoveDown: false})
    selected.before(next)
    const added = document.createElement("p")
    selected.after(added)
    expect(state()).toMatchObject({canMoveUp: true, canMoveDown: true})
    expect(editor.features.manipulation.getStyleState([], document.body, false).target)
      .toMatchObject({canMoveUp: false, canMoveDown: false})
  })

  it("projects swap availability for the top-level container rather than its selected text block", () => {
    document.body.innerHTML = '<p>first</p><blockquote><p>inner</p></blockquote>'
    const inner = document.querySelector("blockquote > p")!
    $.move(inner.firstChild!, 2)
    expect(editor.features.manipulation.getStyleState([], inner, false).target)
      .toMatchObject({canMoveUp: false, canMoveDown: false})
    const state = () => editor.features.manipulation.actions.getStyleState({type: "getStyleState", topLevel: true}).target
    expect(state()).toMatchObject({localName: "blockquote", canMoveUp: true, canMoveDown: false})
    expect(editor.features.layout.moveFloat("up", true)).toBe(true)
    expect(state()).toMatchObject({localName: "blockquote", canMoveUp: false, canMoveDown: true})
  })

  it.each(["none", "right"] as const)("moves an element with authored float %s when CSS computes none, and supports undo and redo", side => {
    const element = document.querySelector("p")!
    $.selectElement(element)
    setFloat(side)
    // A stylesheet can override the authored side on a narrow page.
    const computed = getComputedStyle.bind(globalThis)
    vi.spyOn(globalThis, "getComputedStyle").mockImplementation((node, pseudo) => node === element
      ? new Proxy(computed(node, pseudo), {get: (style, key) => {
        const value = key === "float" ? "none" : Reflect.get(style, key)
        return typeof value === "function" ? value.bind(style) : value
      }}) : computed(node, pseudo))
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    expect(editor.features.layout.moveFloat("down")).toBe(true)
    editor.doc.syncFromDOM()
    expect(document.querySelector("blockquote")!.lastElementChild?.localName).toBe("p")
    editor.doc.undo()
    expect(document.querySelector("blockquote")!.firstElementChild?.localName).toBe("p")
    editor.doc.redo()
    expect(document.querySelector("blockquote")!.lastElementChild?.localName).toBe("p")
  })

  it("uses the current adjacent element after another source inserts content", () => {
    document.body.innerHTML = '<p>first</p><p>selected</p><p>last</p>'
    const selected = document.body.children[1], first = document.body.firstElementChild!
    $.move(selected.firstChild!, 2)
    const inserted = document.createElement("custom-card")
    inserted.innerHTML = '<unfamiliar-element>keep<!--inside--></unfamiliar-element>'
    selected.before(inserted)
    expect(editor.features.layout.moveFloat("up", true)).toBe(true)
    expect(Array.from(document.body.children)).toEqual([first, selected, inserted, document.body.lastElementChild])
    expect(inserted.innerHTML).toBe('<unfamiliar-element>keep<!--inside--></unfamiliar-element>')
    expect($.anchor).toBe(selected.firstChild)
    expect($.anchorOffset).toBe(2)
  })

  it("does not move a captured element after it is disconnected", () => {
    document.body.innerHTML = '<custom-card>selected</custom-card><p>keep</p>'
    const selected = document.body.firstElementChild!
    editor.features.selection.captureElement(selected)
    selected.remove()
    const before = editor.toHTML(true)
    expect(editor.features.layout.moveFloat("down", true)).toBe(false)
    expect(editor.features.layout.moveFloat("up", true)).toBe(false)
    expect(editor.toHTML(true)).toBe(before)
  })

  it.each(["far-left", "far-right"] as const)("uses a placement class for %s and preserves authored styles", side => {
    const paragraph = document.querySelector("p")!
    $.selectElement(paragraph)
    expect(setFloat(side)).toBe(true)
    expect(paragraph.classList.contains(side === "far-left" ? "ww-float-left" : "ww-float-right")).toBe(true)
    expect(paragraph.style.float).toBe("")
    expect(paragraph.style.width).toBe("")
    expect(paragraph.style.maxWidth).toBe("")
    expect(paragraph.style.margin).toBe("")
    for(const property of ["--ww-float-size", "--ww-float-outset", "--ww-float-spacing"]) expect(paragraph.style.getPropertyValue(property)).toBe("")
    expect(setFloat("none")).toBe(true)
    expect(paragraph.classList.contains("ww-float-left")).toBe(false)
    expect(paragraph.classList.contains("ww-float-right")).toBe(false)
    expect(paragraph.classList.contains("ww-float-none")).toBe(false)
    paragraph.style.margin = "12px"
    setFloat("none")
    expect(paragraph.style.margin).toBe("12px")
  })

  it("switches placement classes and removes float classes on a normal-flow drop", () => {
    const paragraph = document.querySelector("p")!
    $.selectElement(paragraph)
    setFloat("far-left")
    setFloat("far-right")
    expect(paragraph.classList.contains("ww-float-right")).toBe(true)
    setFloat("far-left")
    expect(paragraph.classList.contains("ww-float-left")).toBe(true)
    editor.features.manipulation.clearDropFloat(paragraph)
    expect(paragraph.classList.contains("ww-float-left")).toBe(false)
    expect(paragraph.classList.contains("ww-float-right")).toBe(false)
    expect(paragraph.style.float).toBe("")
    expect(paragraph.style.color).toBe("red")
  })

  it("clears legacy float formulas while preserving authored width, color, and classes", () => {
    const paragraph = document.querySelector<HTMLElement>("p")!
    paragraph.classList.add("authored-class", "ww-float-left")
    paragraph.style.cssText = "float: left; width: 42%; max-width: 30rem; margin: 5px var(--ww-float-spacing) 5px var(--ww-float-outset); --ww-float-size: 12rem; --ww-float-outset: calc(0px - var(--ww-lane)); --ww-float-spacing: calc(var(--ww-lane) - var(--ww-float-size)); color: red"
    $.selectElement(paragraph)
    expect(setFloat("none")).toBe(true)
    expect(paragraph.classList.contains("ww-float-left")).toBe(false)
    expect(paragraph.classList.contains("ww-float-none")).toBe(false)
    expect(paragraph.classList.contains("authored-class")).toBe(true)
    expect(paragraph.style.float).toBe("")
    expect(paragraph.style.width).toBe("42%")
    expect(paragraph.style.maxWidth).toBe("30rem")
    expect(paragraph.style.margin).toBe("")
    expect(paragraph.style.color).toBe("red")
    for(const property of ["--ww-float-size", "--ww-float-outset", "--ww-float-spacing"]) expect(paragraph.style.getPropertyValue(property)).toBe("")
  })

  it.each(["left", "right", "none"] as const)("sets %s on the live block without rebuilding its surroundings", side => {
    const paragraph = document.querySelector("p")!
    const nodes = Array.from(paragraph.parentNode!.childNodes)
    paragraph.style.float = "left"
    $.move(paragraph.firstChild!, 2)
    expect(setFloat(side)).toBe(true)
    expect(side === "none"
      ? paragraph.classList.contains("ww-float-left") || paragraph.classList.contains("ww-float-right")
      : paragraph.classList.contains(`ww-float-${side}`)).toBe(side !== "none")
    expect(paragraph.style.float).toBe("")
    expect(paragraph.style.color).toBe("red")
    expect(Array.from(paragraph.parentNode!.childNodes)).toEqual(nodes)
    expect($.anchor).toBe(paragraph.firstChild)
    expect($.anchorOffset).toBe(2)
    expect(document.querySelector(".ww-column-group")).toBeNull()
  })

  it.each([["left", "far-left"], ["right", "far-right"]] as const)("treats legacy %s as %s", (legacy, expected) => {
    const paragraph = document.querySelector("p")!
    $.selectElement(paragraph)
    expect(setFloat(legacy)).toBe(true)
    expect(floatSideFromStyles(getComputedStyle(paragraph).float, paragraph.style, paragraph.classList)).toBe(expected)
    expect(paragraph.style.getPropertyValue("--ww-float-outset")).toBe("")
  })

  it("reads class placement and exposes the authored placement in style state", () => {
    const paragraph = document.querySelector<HTMLElement>("p")!
    paragraph.classList.add("ww-float-right")
    expect(floatSideFromStyles("none", paragraph.style, paragraph.classList)).toBe("far-right")
    $.selectElement(paragraph)
    expect(editor.features.manipulation.getStyleState(["float"], paragraph).target?.float).toBe("far-right")
    paragraph.classList.replace("ww-float-right", "ww-float-left")
    expect(floatSideFromStyles("none", paragraph.style, paragraph.classList)).toBe("far-left")
    expect(editor.features.manipulation.getStyleState(["float"], paragraph).target?.float).toBe("far-left")
    paragraph.classList.add("ww-float-right")
    expect(floatSideFromStyles("none", paragraph.style, paragraph.classList)).toBe("far-right")
    paragraph.classList.add("ww-float-none")
    expect(floatSideFromStyles("none", paragraph.style, paragraph.classList)).toBe("none")
  })

  it("floats a captured custom element without touching its contents or selection", () => {
    const widget = document.querySelector("custom-card")!
    widget.innerHTML = '<div style="display:grid"><span>Private content</span></div>'
    const contents = widget.innerHTML
    editor.features.selection.captureElement(widget)
    expect(setFloat("far-right")).toBe(true)
    expect(widget.classList.contains("ww-float-right")).toBe(true)
    expect(widget.innerHTML).toBe(contents)
    expect(editor.features.selection.captureSelectedElement).toBe(widget)
  })

  it("does not target widget internals, a disconnected selection or the document", () => {
    const widget = document.querySelector("custom-card")!
    const child = widget.appendChild(document.createElement("p"))
    expect(editor.features.manipulation.setFloat(child, "left")).toBe(false)
    const paragraph = document.querySelector("blockquote > p")!
    $.selectElement(paragraph)
    paragraph.remove()
    expect(setFloat("far-left")).toBe(false)
    expect(editor.features.manipulation.setFloat(document.body, "right")).toBe(false)
    expect(document.body.style.float).toBe("")
  })

  it.each(["canvas", "slides"] as const)("withholds floats in %s", mode => {
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const target = document.querySelector("custom-card")!
    $.selectElement(target)
    const before = target.getAttribute("style")
    expect(setFloat("far-left")).toBe(false)
    expect(target.getAttribute("style")).toBe(before)
    expect(editor.features.manipulation.floatContainer(document.querySelector("p")!, target)).toBeNull()
  })

  it("undoes and redoes the float and serializes native CSS without editing artifacts", () => {
    const paragraph = document.querySelector("p")!
    $.selectElement(paragraph)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    $.selectElement(document.querySelector("p")!)
    expect(setFloat("far-right")).toBe(true)
    editor.doc.syncFromDOM()
    const floated = editor.toHTML(true)
    expect(floated).toContain("ww-float-right")
    expect(floated).not.toContain("◆")
    expect(floated).not.toContain("ww-column")
    expect(cloneWithoutEditorMarkers(paragraph, true).classList.contains("ww-float-right")).toBe(true)
    editor.doc.undo()
    expect(document.querySelector<HTMLElement>("p")!.classList.contains("ww-float-right")).toBe(false)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(floated)
  })

  it("clears the current remotely authored float without changing adjacent content", () => {
    editor.doc.syncFromDOM()
    const remote = new Y.Doc()
    try {
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
      const section = sharedDOMBody(remote).get(0) as Y.XmlElement
      const paragraph = section.get(0) as Y.XmlElement
      paragraph.setAttribute("class", "ww-float-right")
      Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(remote, Y.encodeStateVector(editor.doc.doc)), "remote-client")
      const live = document.querySelector<HTMLElement>("p")!
      expect(live.classList.contains("ww-float-right")).toBe(true)
      $.selectElement(live)
      expect(setFloat("none")).toBe(true)
      expect(live.classList.contains("ww-float-right")).toBe(false)
      expect(live.classList.contains("ww-float-none")).toBe(false)
      expect(live.style.color).toBe("red")
      expect(document.querySelector("custom-card")!.getAttribute("data-authored")).toBe("yes")
    }
    finally { remote.destroy() }
  })

  it("clears legacy inline floats and preserves authored declarations when switching sides", () => {
    const stylesheet = document.createElement("style")
    stylesheet.textContent = "p {float: right !important}"
    document.head.append(stylesheet)
    try {
      const paragraph = document.querySelector("p")!
      $.selectElement(paragraph)
      expect(setFloat("none")).toBe(true)
      expect(getComputedStyle(paragraph).float).toBe("none")
      paragraph.style.setProperty("float", "left", "important")
      expect(setFloat("far-right")).toBe(true)
      expect(paragraph.style.float).toBe("")
      expect(paragraph.classList.contains("ww-float-right")).toBe(true)
    }
    finally { stylesheet.remove() }
  })

  it("preserves authored media width constraints while floating", () => {
    const image = document.createElement("picture")
    image.append(document.createElement("img"))
    image.style.width = "100%"
    image.style.maxWidth = "30rem"
    document.querySelector("blockquote")!.prepend(image)
    $.selectElement(image)
    expect(setFloat("far-right")).toBe(true)
    expect(image.style.width).toBe("100%")
    expect(image.style.maxWidth).toBe("30rem")
    expect(setFloat("far-left")).toBe(true)
    expect(image.style.maxWidth).toBe("30rem")
    expect(setFloat("none")).toBe(true)
    expect(image.style.maxWidth).toBe("30rem")
    image.style.removeProperty("max-width")
    setFloat("far-right")
    expect(image.style.maxWidth).toBe("")
    setFloat("none")
    expect(image.style.maxWidth).toBe("")
  })

  it("does not expose former column, flex or grid commands or selection controls", () => {
    expect(Object.keys(editor.features.layout.actions)).toEqual(["setFullWidth", "setFloatSticky", "setFloat", "moveFloat", "movePlacement"])
    const quote = document.querySelector("blockquote")!
    quote.style.display = "grid"
    $.selectElement(quote)
    editor.features.layout.refresh()
    expect(editor.features.layout.getState()).toBeNull()
    expect(editor.appendix.querySelector('[part="layout-overlay"]')).toBeNull()
    expect(document.querySelector(".◆layout-selected")).toBeNull()
  })
})
