// @vitest-environment happy-dom
import {hasPresentationState, presentationStateElements} from "../presentation-state.js"
import {readCaptionEnumeration} from "../caption-enumeration"
import {attributionAttributes} from "../attribution.js"
import {documentThemeProperties} from "../document-theme-options"
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import "happy-dom"
import '@testing-library/jest-dom/vitest'

import * as Y from "yjs"
import { DOMEditor } from "../domeditor"
import {sharedDOMBody} from "../domdoc"
import { $, cloneWithoutEditorMarkers, getInertDocument } from "../utility"
import {excludedMarkNames} from "../marks"
import {documentSectionNames} from "../document-sections"
import {mathElement} from "../math"
import {graphicShapeDragType} from "../graphic"
import {elementAttributeState} from "../element-attributes"
import {floatSideFromStyles} from "../element-styles"
import {isMediaType, mediaDefaultHTML} from "../media"
import {elementDragType, nodeDragType, insertionMenuItems, ribbonInsertionDragType} from "../components/insertion-menu"
import {replayHostDrag, selectionChangeEvent, type RibbonDropPosition, type SelectionChangeDetail} from "../editor-bridge"
import {
  createManipulationHarness,
  fragmentFromHTML,
  packageDrop,
  ribbonData,
  shapeData,
  transferEvent,
} from "./manipulation.test-utils"

const {
  setup, teardown, expectBodyToBe, expectClassFloat, expectFarFloat, expectNoFloat, beginDrag, dropAt,
} = createManipulationHarness(vi, expect, () => editor)

let editor: DOMEditor

beforeEach(async () => {
  editor = await setup()
})

afterEach(() => teardown())

describe("unified content transfer (continued)", () => {
  beforeEach(() => {
    vi.spyOn(DataTransfer.prototype, "setDragImage").mockImplementation(() => {})
  })

  it.each([false, true])("uses one projected flow slot beside a sole float (empty paragraph first: %s)", paragraphFirst => {
    const media = '<picture id="only-source" style="position:static;float:right;height:120px;margin:0" class="ww-float-right"><!--inside--><img alt="only"></picture>'
    const paragraph = '<p id="empty"><br></p>'
    document.body.innerHTML = paragraphFirst ? paragraph + '<!--keep-->' + media : media + '<!--keep-->' + paragraph
    document.body.style.cssText = '--ww-float-width:280px;padding-left:200px;padding-right:480px'
    const source = document.querySelector("picture")!, empty = document.querySelector("p")!
    const children = Array.from(source.childNodes), authored = document.body.innerHTML
    const rect = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function(this: HTMLElement) {
      if(this === document.body) return new DOMRect(0, 0, 1400, 700)
      if(this === source) return new DOMRect(1100, 20, 140, 120)
      if(this === empty) return new DOMRect(200, 20, 720, 28)
      // Supply the layout engine's result for the isolated no-float projection.
      if(this.getRootNode() instanceof ShadowRoot && parseFloat(this.style.blockSize) === 0) return new DOMRect(340, 20, 720, 0)
      return rect.call(this)
    })
    const clone = vi.spyOn(source, "cloneNode")
    const {data, surface} = beginDrag(source)
    const reference = paragraphFirst ? empty : source
    for(const y of [18, 34, 50, 100]) {
      document.body.dispatchEvent(transferEvent("dragover", data, {clientX: 700, clientY:y}))
      const marker = editor.appendix.querySelector<HTMLElement>('[part~="drop-range-gap"]')!
      expect(marker).not.toBeNull()
      expect(marker.style.left).toBe("340px")
      expect(marker.style.top).toBe("20px")
      expect(marker.style.width).toBe("720px")
      const range = editor.features.manipulation.dropRange(new MouseEvent("mousemove", {clientX:700, clientY:y}), source)!
      expect(range.startContainer).toBe(document.body)
      expect(document.body.childNodes[range.startOffset]).toBe(reference)
    }
    expect(clone).not.toHaveBeenCalled()
    expect(document.body.innerHTML).toBe(authored)
    expect(Array.from(source.childNodes)).toEqual(children)
    // Live edits invalidate the empty slot before the geometry cache rebuilds.
    empty.textContent = "Now authored content"
    expect(editor.features.manipulation.emptyFlowDropRange(new MouseEvent("mousemove", {clientX:700, clientY:100}), source)).toBeNull()
    surface.dispatchEvent(transferEvent("dragend", data))
    expect(editor.appendix.querySelector('[part~="drop-range-gap"]')).toBeNull()
    expect(editor.appendix.querySelectorAll('div[style*="visibility: hidden"]')).toHaveLength(0)
  })

  it("keeps the visible content column available when a projected float would cover it", () => {
    document.body.innerHTML = '<picture><img alt="first"></picture><picture><img alt="second"></picture><video class="ww-float-right" style="float:right;width:720px;height:300px"></video>'
    document.body.style.cssText = '--ww-float-width:720px;padding-left:340px;padding-right:340px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1400, 700))
    const [first, second, source] = Array.from(document.body.children)
    vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(340, 50, 720, 200))
    vi.spyOn(second, "getBoundingClientRect").mockReturnValue(new DOMRect(340, 250, 720, 200))
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(1100, 50, 720, 300))
    // Native hit testing resolves atomic media to an outer boundary.
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: document.body, offset: 2})
    const {data} = beginDrag(source)
    expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:700, clientY:350}), source)).toBeNull()
    const point = {clientX: 700, clientY: 252}
    second.dispatchEvent(transferEvent("dragover", data, point))
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    const marker = editor.appendix.querySelector<HTMLElement>('[part~="drop-range-gap"]')!
    expect(marker.style.width).toBe("720px")
    expect(marker.style.height).toBe("24px")
    expect(marker.style.top).toBe("250px")
    second.dispatchEvent(transferEvent("drop", data, point))
    expect(Array.from(document.body.children)).toEqual([first, source, second])
    expect(source).not.toHaveClass("ww-float-right")
    expect(marker.isConnected).toBe(false)
  })

  it("keeps float drop previews at the top when attribution reserves space below", () => {
    document.body.innerHTML = '<video style="width:40px;height:60px;--ww-float-attribution-before:18px"></video><p>target</p>'
    const source = document.querySelector("video")!, target = document.querySelector("p")!
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 200, 40, 60))
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 100, 30))
    editor.features.manipulation.showFloatDropPreview(target, "right", "transfer", source)
    expect(parseFloat(editor.appendix.querySelector<HTMLElement>("#◆float-drop-preview")!.style.top)).toBe(50)
  })

  it("measures a standard insertion once per lane across many sibling targets", () => {
    document.body.innerHTML = Array.from({length:50}, (_, index) => `<p>${index}</p>`).join("")
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 600, 2000))
    for(const [index, paragraph] of Array.from(document.querySelectorAll("p")).entries()) {
      vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(0, index * 40, 600, 30))
    }
    const source = document.createElement("video")
    const clone = vi.spyOn(source, "cloneNode")
    expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:300, clientY:1990}), source)).toBeNull()
    expect(clone).toHaveBeenCalledTimes(2)
    for(let index = 0; index < 50; index++) editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:300, clientY:index * 40}), source)
    expect(clone).toHaveBeenCalledTimes(2)
    expect(editor.appendix.querySelector("video")).toBeNull()
    expect(document.body.querySelectorAll("p")).toHaveLength(50)
  })

  it("does not keep a remotely removed preview target eligible for dropping", () => {
    document.body.innerHTML = '<video style="width:40px;height:60px"></video><p>target</p>'
    const source = document.querySelector("video")!, target = document.querySelector("p")!
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 100, 30))
    editor.features.manipulation.showFloatDropPreview(target, "left", "transfer", source)
    target.remove()
    expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:120, clientY:70}), source)).toBeNull()
  })

  it.each([[5, "left"], [1395, "right"]] as const)("floats gutter drops at x=%i below a mostly empty document", (x, side) => {
    document.body.innerHTML = '<p>Only paragraph</p>'
    document.body.style.cssText = '--ww-float-width:280px;padding-left:340px;padding-right:340px'
    Object.defineProperty(document.documentElement, "clientWidth", {configurable: true, value: 1400})
    try {
      const paragraph = document.querySelector("p")!
      vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1400, 700))
      vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(340, 20, 720, 30))
      vi.spyOn($, "pointFromCoords").mockReturnValue({node: document.body, offset: 1})
      const data = ribbonData("video")
      const point = {clientX: x, clientY: 690}
      document.body.dispatchEvent(transferEvent("dragover", data, point))
      const preview = editor.appendix.querySelector("#◆float-drop-preview")
      expect(preview?.getAttribute("part")).toContain(`float-drop-preview-${side}`)
      document.body.dispatchEvent(transferEvent("drop", data, point))
      const video = document.querySelector("video")!
      expectClassFloat(video, side)
      expect(video.nextElementSibling).toBe(paragraph)
      expect(video.style.position).toBe("")
      expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
      expect(editor.toHTML(true)).not.toContain("◆")
      editor.doc.syncFromDOM()
      const floated = editor.toHTML(true)
      editor.doc.undo()
      expect(document.querySelector("video")).toBeNull()
      editor.doc.redo()
      expect(editor.toHTML(true)).toBe(floated)
    }
    finally { Reflect.deleteProperty(document.documentElement, "clientWidth") }
  })

  it.each([[5, "left"], [1395, "right"]] as const)("floats a dragged paragraph in the %s outer margin even when the caret resolves to another paragraph", (x, side) => {
    document.body.innerHTML = '<p id="source">Source</p><p id="anchor">Anchor</p>'
    document.body.style.cssText = '--ww-float-width:280px;padding-left:340px;padding-right:340px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1400, 700))
    const source = document.querySelector<HTMLElement>("#source")!, anchor = document.querySelector<HTMLElement>("#anchor")!
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(340, 20, 720, 30))
    vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue(new DOMRect(340, 100, 720, 30))
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: anchor.firstChild!, offset: 2})
    const {data} = beginDrag(source)
    const point = {clientX: x, clientY: 690}
    document.documentElement.dispatchEvent(transferEvent("dragover", data, point))
    expect(editor.appendix.querySelector("#◆float-drop-preview")?.getAttribute("part")).toContain(`float-drop-preview-${side}`)
    document.documentElement.dispatchEvent(transferEvent("drop", data, point))
    expect(source.classList.contains(`ww-float-${side}`)).toBe(true)
    expect(source.nextElementSibling).toBe(anchor)
    expect(source.textContent).toBe("Source")
    expect(anchor.textContent).toBe("Anchor")
  })

  it.each(["left", "right"] as const)("offers both float columns when the existing float is on the %s", side => {
    document.body.innerHTML = `<blockquote class="ww-float-${side}">Existing</blockquote><p>Anchor</p><video style="width:80px;height:60px"></video>`
    document.body.style.cssText = '--ww-float-width:280px;padding-left:340px;padding-right:340px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1400, 700))
    const anchor = document.querySelector("p")!, source = document.querySelector("video")!
    vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue(new DOMRect(340, 20, 720, 30))
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: anchor.firstChild!, offset: 2})
    for(const targetSide of ["left", "right"] as const) {
      const data = beginDrag(source).data, point = {clientX: targetSide === "left" ? 5 : 1395, clientY: 690}
      document.documentElement.dispatchEvent(transferEvent("dragover", data, point))
      expect(editor.appendix.querySelector("#◆float-drop-preview")?.getAttribute("part")).toContain(`float-drop-preview-${targetSide}`)
      document.documentElement.dispatchEvent(transferEvent("drop", data, point))
      expect(source.classList.contains(`ww-float-${targetSide}`)).toBe(true)
      expect(document.querySelector("blockquote")!.classList.contains(`ww-float-${side}`)).toBe(true)
    }
  })

  it("chooses the nearest live gutter anchor without remeasuring or floating content-column gaps", () => {
    document.body.innerHTML = '<p>first</p><p>last</p>'
    document.body.style.cssText = '--ww-float-width:280px;padding-left:340px;padding-right:340px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1400, 700))
    const paragraphs = Array.from(document.querySelectorAll("p"))
    const firstBox = vi.spyOn(paragraphs[0], "getBoundingClientRect").mockReturnValue(new DOMRect(340, 20, 720, 30))
    const lastBox = vi.spyOn(paragraphs[1], "getBoundingClientRect").mockReturnValue(new DOMRect(340, 200, 720, 30))
    const source = document.createElement("video")
    source.controls = true
    editor.features.manipulation.prepareFloatDropTargets(source)
    firstBox.mockClear(); lastBox.mockClear()
    const point = new MouseEvent("mousemove", {clientX:1395, clientY:690})
    expect(editor.features.manipulation.floatDropTarget(point, source)).toBe(paragraphs[1])
    expect(editor.features.manipulation.floatSide(paragraphs[1], 1395)).toBe("right")
    expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:700, clientY:690}), source)).toBeNull()
    paragraphs[1].remove()
    expect(editor.features.manipulation.floatDropTarget(point, source)).toBe(paragraphs[0])
    expect(firstBox).not.toHaveBeenCalled()
    expect(lastBox).not.toHaveBeenCalled()
  })

  it.each(["video", "svg", "table", "test-widget"])("floats a dragged %s from an empty gutter without rebuilding its contents", tag => {
    editor.schema.extendWidgets([{tagName: "test-widget"}])
    document.body.innerHTML = `<p>anchor</p>${tag === "table" ? '<table><tbody><tr><td>keep</td></tr></tbody></table>' : `<${tag}><!--keep--></${tag}>`}`
    document.body.style.cssText = '--ww-float-width:280px;padding-left:340px;padding-right:340px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1400, 700))
    const paragraph = document.querySelector("p")!, source = document.body.lastElementChild!
    const children = Array.from(source.childNodes)
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(340, 20, 720, 30))
    const {data} = beginDrag(source)
    const point = {clientX:1395, clientY:690}
    document.body.dispatchEvent(transferEvent("dragover", data, point))
    expect(editor.appendix.querySelector("#◆float-drop-preview")).not.toBeNull()
    document.body.dispatchEvent(transferEvent("drop", data, point))
    expect(source.nextElementSibling).toBe(paragraph)
    expectClassFloat(source as HTMLElement | SVGSVGElement, "right")
    expect(Array.from(source.childNodes)).toEqual(children)
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).not.toContain("◆")
  })

  it("extends a narrow nested element's side targets through the full viewport margins", () => {
    document.body.innerHTML = '<blockquote><p>nested</p></blockquote>'
    document.body.style.cssText = '--ww-float-width:280px;padding-left:340px;padding-right:340px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1400, 700))
    vi.spyOn(document.querySelector("blockquote")!, "getBoundingClientRect").mockReturnValue(new DOMRect(500, 20, 200, 30))
    vi.spyOn(document.querySelector("p")!, "getBoundingClientRect").mockReturnValue(new DOMRect(500, 20, 200, 30))
    const source = document.createElement("p")
    expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:1000, clientY:690}), source)).toBe(document.querySelector("p"))
    expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:1395, clientY:690}), source)).toBe(document.querySelector("p"))
  })

  describe("float drop zones of a long document", () => {
    type Targets = {byTop?: unknown[]} | null
    const targets = () => (editor.features.manipulation as unknown as {floatDropTargets: Targets}).floatDropTargets
    let scrollY: PropertyDescriptor | undefined
    beforeEach(() => {
      scrollY = Object.getOwnPropertyDescriptor(window, "scrollY")
      Object.defineProperty(window, "scrollY", {configurable: true, value: 0})
    })
    afterEach(() => {
      if(scrollY) Object.defineProperty(window, "scrollY", scrollY)
      else Reflect.deleteProperty(window, "scrollY")
    })
    const scrollTo = (y: number) => {
      Object.defineProperty(window, "scrollY", {configurable: true, value: y})
      document.dispatchEvent(new Event("scroll"))
    }

    /** Irregular but valid structure: unequal heights, overlapping boxes,
     * out-of-order tops, nested lists and tables, a widget and an empty box. */
    function longDocument() {
      const blocks: string[] = []
      for(let index = 0; index < 120; index++) {
        blocks.push(index % 17 === 5 ? `<ul><li>item ${index}</li><li>item ${index}b</li></ul>`
          : index % 23 === 7 ? `<table><tbody><tr><td>cell ${index}</td><td>cell ${index}b</td></tr></tbody></table>`
          : index % 29 === 3 ? `<demo-widget>widget ${index}<!--keep--></demo-widget>`
          : `<p>paragraph ${index}</p>`)
      }
      document.body.innerHTML = blocks.join("") + '<video controls style="width:80px;height:90px"></video>'
      document.body.style.cssText = '--ww-float-width:280px;padding-left:340px;padding-right:340px'
      vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1400, 20000))
      let top = 10
      for(const [index, element] of Array.from(document.body.querySelectorAll("p, ul, li, table, tbody, tr, td, demo-widget")).entries()) {
        const height = index % 11 === 4 ? 0 : 20 + index * 7 % 53
        // Every ninth box overlaps its predecessor and every thirteenth sits
        // above it, as negative margins or positioned content can.
        const y = index % 13 === 6 ? top - 120 : index % 9 === 2 ? top - 15 : top
        vi.spyOn(element, "getBoundingClientRect").mockReturnValue(new DOMRect(340 + index % 3 * 20, y, 720 - index % 3 * 40, height))
        top += element.localName === "li" || element.localName === "td" || element.localName === "tr" || element.localName === "tbody" ? 0 : height + 12
      }
      const source = document.querySelector("video")!
      vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(340, top, 80, 90))
      return source
    }

    /** A paragraph whose box no other box shares or follows closely. */
    function plainAnchor(minimumTop: number) {
      const tops = Array.from(document.body.querySelectorAll("*")).map(element => element.getBoundingClientRect().top)
      return Array.from(document.body.children).find(element => {
        const box = element.getBoundingClientRect()
        return element.localName === "p" && box.top > minimumTop && box.height > 0
          && tops.filter(top => top >= box.top - 100 && top <= box.top + 30).length === 1
      })!
    }

    it("selects the same target and preview rectangle as a scan of every zone, before and after scrolling", () => {
      const source = longDocument()
      const manipulation = editor.features.manipulation
      manipulation.prepareFloatDropTargets(source)
      const prepared = targets()!
      expect(prepared.byTop).toBeDefined()
      let seed = 11, compared = 0, found = 0
      const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
      for(const scroll of [0, 2400, 5100, 900]) {
        scrollTo(scroll)
        for(let index = 0; index < 400; index++) {
          const event = new MouseEvent("mousemove", {clientX: random() * 1600 - 100, clientY: random() * 1100 - 150})
          const indexed = manipulation.floatDropTarget(event, source)
          const indexedHit = (manipulation as unknown as {floatDropHit: unknown}).floatDropHit
          const byTop = prepared.byTop
          prepared.byTop = undefined
          try {
            expect(manipulation.floatDropTarget(event, source)).toBe(indexed)
            expect((manipulation as unknown as {floatDropHit: unknown}).floatDropHit).toEqual(indexedHit)
          }
          finally { prepared.byTop = byTop }
          compared++
          if(indexed) found++
        }
      }
      expect(compared).toBe(1600)
      expect(found).toBeGreaterThan(400)
      // Hovering never measured again.
      expect(targets()).toBe(prepared)
      // An unusable scroll offset falls back to the scan and still ends.
      scrollTo(Number.NaN)
      manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX: 1395, clientY: 300}), source)
    })

    it("offers anchors that were off-screen at drag start when the drag scrolls to them, and drops there with undo and redo", () => {
      const source = longDocument()
      const far = plainAnchor(3000)
      const box = far.getBoundingClientRect()
      expect(box.top).toBeGreaterThan(3000)
      editor.doc.syncFromDOM()
      editor.doc.stopCapturing()
      const before = editor.toHTML(true)
      const {data} = beginDrag(source)
      const prepared = targets()
      vi.spyOn($, "pointFromCoords").mockReturnValue({node: far.firstChild!, offset: 1})
      const zone = (prepared as unknown as {zones: {container: Element, side: string, rect: DOMRect}[]}).zones
        .find(zone => zone.container === far && zone.side === "right")!
      // The pointer stays in the viewport while the document scrolls beneath it.
      const scroll = zone.rect.top - 300
      scrollTo(scroll)
      const point = {clientX: 1395, clientY: 310}
      document.body.dispatchEvent(transferEvent("dragover", data, point))
      expect(targets()).toBe(prepared)
      const preview = editor.appendix.querySelector<HTMLElement>("#◆float-drop-preview")!
      expect(preview.getAttribute("part")).toContain("float-drop-preview-right")
      // At the zone measured at drag start, moved by the scroll since.
      expect(parseFloat(preview.style.top)).toBeCloseTo(zone.rect.top - scroll)
      document.body.dispatchEvent(transferEvent("drop", data, point))
      expect(source.nextElementSibling).toBe(far)
      expectClassFloat(source, "right")
      expect(targets()).toBeNull()
      editor.doc.syncFromDOM()
      const floated = editor.toHTML(true)
      expect(floated).not.toMatch(/◆|float-drop-preview/)
      editor.doc.undo()
      expect(editor.toHTML(true)).toBe(before)
      editor.doc.redo()
      expect(editor.toHTML(true)).toBe(floated)
    })

    it("releases measurement, observers and listeners when the drag is cancelled or the editor is destroyed", () => {
      const source = longDocument()
      const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect")
      const removed = vi.spyOn(document, "removeEventListener")
      const {data, surface} = beginDrag(source)
      expect(targets()).not.toBeNull()
      document.body.dispatchEvent(transferEvent("dragover", data, {clientX: 1395, clientY: 300}))
      surface.dispatchEvent(transferEvent("dragend", data))
      expect(targets()).toBeNull()
      expect(disconnect).toHaveBeenCalled()
      expect(removed.mock.calls.some(([type]) => type === "scroll")).toBe(true)
      expect(Array.from(editor.appendix.querySelectorAll("div")).some(element => element.style.position === "fixed" && element.style.visibility === "hidden")).toBe(false)
      expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()

      beginDrag(source)
      expect(targets()).not.toBeNull()
      editor.features.manipulation.disable()
      expect(targets()).toBeNull()
      expect(document.body.innerHTML).not.toMatch(/◆|float-drop-preview/)
    })

    it.each(["anchor", "source"] as const)("rebuilds after a remote edit replaces the %s during the drag", async replaced => {
      const source = longDocument()
      const anchor = plainAnchor(1500)
      const box = anchor.getBoundingClientRect()
      editor.features.manipulation.prepareFloatDropTargets(source)
      const prepared = targets()
      const replacement = (replaced === "anchor" ? anchor : source).cloneNode(true) as Element
      vi.spyOn(replacement, "getBoundingClientRect").mockReturnValue(replaced === "anchor" ? box : source.getBoundingClientRect())
      ;(replaced === "anchor" ? anchor : source).replaceWith(replacement)
      const point = new MouseEvent("mousemove", {clientX: 1395, clientY: box.top + 2})
      // A stale anchor is never offered, even before the rebuild.
      if(replaced === "anchor") expect(editor.features.manipulation.floatDropTarget(point, source)).not.toBe(anchor)
      await new Promise(resolve => setTimeout(resolve))
      await new Promise(resolve => requestAnimationFrame(resolve))
      await new Promise(resolve => requestAnimationFrame(resolve))
      expect(targets()).not.toBe(prepared)
      if(replaced === "anchor") expect(editor.features.manipulation.floatDropTarget(point, source)).toBe(replacement)
      else {
        // The detached source is measured as a template; nothing authored changes.
        const html = document.body.innerHTML
        editor.features.manipulation.floatDropTarget(point, source)
        expect(document.body.innerHTML).toBe(html)
        expect(source.isConnected).toBe(false)
      }
      editor.features.manipulation.clearFloatDropTargets()
      expect(targets()).toBeNull()
    })
  })

  it("floats the document's sole dragged element in a gutter while keeping self-hover inert", () => {
    document.body.innerHTML = '<video controls style="width:120px;height:60px"></video>'
    document.body.style.cssText = '--ww-float-width:280px;padding-left:340px;padding-right:340px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1400, 700))
    const source = document.querySelector("video")!
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(640, 20, 120, 60))
    const {data} = beginDrag(source)
    source.dispatchEvent(transferEvent("dragover", data, {clientX:700, clientY:50}))
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    const point = {clientX:1395, clientY:690}
    document.body.dispatchEvent(transferEvent("dragover", data, point))
    expect(editor.appendix.querySelector("#◆float-drop-preview")).not.toBeNull()
    document.body.dispatchEvent(transferEvent("drop", data, point))
    expectClassFloat(source, "right")
    expect(source.parentElement).toBe(document.body)
    expect(source.nextElementSibling?.localName).toBe("p")
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
  })

  it.each([false, true])("floats a dragged media element beside the target paragraph in reading order (copy: %s)", copy => {
    for(const [x, side] of [[80, "left"], [220, "right"]] as const) {
      document.body.innerHTML = '<picture style="position: absolute; width: 40px"><img alt="dragged"></picture><p>target</p>'
      const source = document.querySelector("picture") as HTMLElement
      const paragraph = document.querySelector("p")!
      vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 100, 100))
      const {data} = beginDrag(source)
      vi.spyOn($, "pointFromCoords").mockReturnValue({node: paragraph.firstChild!, offset: 3})
      document.body.dispatchEvent(transferEvent("dragover", data, {clientX: x, clientY: 15, ctrlKey: copy}))
      const preview = editor.appendix.querySelector<HTMLElement>("#◆float-drop-preview")!
      expect(preview).not.toBeNull()
      expect(preview.getAttribute("part")).toContain(`float-drop-preview-${side}`)
      expect(parseFloat(preview.style.left)).toBeCloseTo(side === "left" ? 100 : 160)
      expect(parseFloat(preview.style.width)).toBeCloseTo(40)
      expect(hasPresentationState(document.body, "drop-selection-active")).toBe(true)
      document.body.dispatchEvent(transferEvent("dragover", data, {clientX: x, clientY: 15, ctrlKey: copy}))
      expect(editor.appendix.querySelector("#◆float-drop-preview")).toBe(preview)
      document.body.dispatchEvent(transferEvent("drop", data, {clientX: x, clientY: 15, ctrlKey: copy}))
      const placed = paragraph.previousElementSibling as HTMLElement
      expect(placed).not.toBeNull()
      expect(placed.localName).toBe("picture")
      expect(paragraph.querySelector("img")).toBeNull()
      expectClassFloat(placed, side)
      expect(placed.style.position).toBe("absolute")
      expect(placed.style.width).toBe("40px")
      expect(placed === source).toBe(!copy)
      expect(paragraph.textContent).toBe("target")
      expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
      expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    }
  })

  it.each([[80, "left"], [220, "right"], [500, "right"]] as const)("floats externally dropped media at x=%i using native CSS", (x, side) => {
    document.body.innerHTML = "<p>target</p>"
    const paragraph = document.querySelector("p")!
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 100, 100))
    const data = new DataTransfer()
    data.setData("text/html", '<img alt="external">')

    dropAt(data, paragraph.firstChild!, 3, {clientX: x, clientY: 50})

    const placed = paragraph.previousElementSibling as HTMLElement
    expect(placed).not.toBeNull()
    expect(placed.localName).toBe("picture")
    expect(placed.querySelector('img[alt="external"]')).not.toBeNull()
    expectClassFloat(placed, side)
    expect(paragraph.querySelector("img")).toBeNull()
  })

  it.each([[95, 50], [205, 50], [150, -10], [150, 110]])("keeps spacing beside the target free of float drops at (%i, %i)", (x, y) => {
    document.body.innerHTML = '<picture style="color: red; float: left; margin: 8px"><source srcset="wide.webp"><img src="fallback.png" alt="media"></picture><p>target</p>'
    const media = document.querySelector("picture") as HTMLElement
    const target = document.querySelector("p")!
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 100, 100))
    const {data} = beginDrag(media)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: target.firstChild!, offset: 3})

    document.body.dispatchEvent(transferEvent("dragover", data, {clientX: x, clientY: y}))
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    document.body.dispatchEvent(transferEvent("drop", data, {clientX: x, clientY: y}))

    expect(media.querySelector("source")?.getAttribute("srcset")).toBe("wide.webp")
    expect(media.querySelector("img")?.getAttribute("src")).toBe("fallback.png")
    expect(media.style.float).toBe("")
    expect(media.style.margin).toBe("")
    expect(media.style.marginInlineStart).toBe("")
    expect(media.style.marginInlineEnd).toBe("")
    expect(media.style.color).toBe("red")
    expect([...document.body.querySelectorAll("p")].map(paragraph => paragraph.textContent)).toEqual(["tar", "get"])
  })

  it.each([[90, 50], [210, 50], [150, -10], [150, 110]])("does not apply default float styles to external picture media outside the target box at (%i, %i)", (x, y) => {
    document.body.innerHTML = "<p>target</p>"
    const target = document.querySelector("p")!
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 100, 100))
    const data = new DataTransfer()
    data.setData("text/html", '<picture><source srcset="wide.webp"><img src="fallback.png" alt="media"></picture>')
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: target.firstChild!, offset: 3})

    document.body.dispatchEvent(transferEvent("drop", data, {clientX: x, clientY: y}))

    const media = document.querySelector("picture") as HTMLElement
    expect(media.querySelector("source")?.getAttribute("srcset")).toBe("wide.webp")
    expect(media.querySelector("img")?.getAttribute("src")).toBe("fallback.png")
    expect(media.style.float).toBe("")
    expect(media.style.maxWidth).toBe("")
    expect(media.style.margin).toBe("")
  })

  it.each(["before", "after"] as const)("clears float and margin declarations on a dragged gap drop %s the target", position => {
    document.body.innerHTML = '<picture style="float: left; max-width: 50%; margin: 5px; margin-inline-start: 8px; margin-block-end: 9px"><img alt="media"></picture><p>target</p>'
    const source = document.querySelector("picture") as HTMLElement
    const target = document.querySelector("p")!
    const originalStyle = source.getAttribute("style")
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const {data} = beginDrag(source)

    dropAt(data, document.body, position === "before" ? 1 : 2)

    expect(source.parentElement).toBe(document.body)
    expect(source.style.float).toBe("")
    expect(source.style.margin).toBe("")
    expect(source.style.marginInlineStart).toBe("")
    expect(source.style.marginBlockEnd).toBe("")
    expect(source.nextElementSibling === target).toBe(position === "before")
    expect(source.previousElementSibling === target).toBe(position === "after")
    editor.doc.syncFromDOM()
    const droppedStyle = source.getAttribute("style")
    editor.doc.undo()
    expect(document.querySelector("picture")?.getAttribute("style")).toBe(originalStyle)
    editor.doc.redo()
    expect(document.querySelector("picture")?.getAttribute("style")).toBe(droppedStyle)
  })

  it("clears float and margins from a copied gap drop while preserving the original", () => {
    document.body.innerHTML = '<picture style="float: left; margin: 5px; margin-inline-start: 8px"><img alt="media"></picture><p>target</p>'
    const source = document.querySelector("picture") as HTMLElement
    const originalStyle = source.getAttribute("style")
    const {data} = beginDrag(source)

    dropAt(data, document.body, 2, {ctrlKey: true})

    const copy = document.querySelectorAll("picture")[1] as HTMLElement
    expect(copy).not.toBe(source)
    expect(copy.style.float).toBe("")
    expect(copy.style.margin).toBe("")
    expect(copy.style.marginInlineStart).toBe("")
    expect(source.getAttribute("style")).toBe(originalStyle)
  })

  it("clears float and margins from externally dropped styled media at a gap", () => {
    document.body.innerHTML = "<p>first</p><p>last</p>"
    const data = new DataTransfer()
    data.setData("text/html", '<picture style="color: red; float: right; margin: 5px; margin-inline-start: 8px; margin-block-end: 9px"><img alt="external"></picture>')

    dropAt(data, document.body, 1)

    const media = document.querySelector("picture") as HTMLElement
    expect(media.style.float).toBe("")
    expect(media.style.margin).toBe("")
    expect(media.style.marginInlineStart).toBe("")
    expect(media.style.marginBlockEnd).toBe("")
    expect(media.nextElementSibling?.textContent).toBe("last")
  })

  it("does not float a drop into a quote's background gap between paragraphs", () => {
    document.body.innerHTML = '<p>source</p><blockquote><p>first</p><p>last</p></blockquote>'
    const source = document.body.firstElementChild! as HTMLElement
    const quote = document.querySelector("blockquote")!
    vi.spyOn(quote, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 100, 100))
    const {data} = beginDrag(source)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: quote, offset: 1})

    quote.dispatchEvent(transferEvent("dragover", data, {clientX: 150, clientY: 75}))
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    quote.dispatchEvent(transferEvent("drop", data, {clientX: 150, clientY: 75}))

    expect(source.style.float).toBe("")
    expect(source.style.maxWidth).toBe("")
    expect(source.style.margin).toBe("")
    expect(Array.from(quote.children).map(child => child.textContent)).toEqual(["first", "source", "last"])
  })

  it.each(["webwriter-map", "webwriter-code-javascript", "svg"])("capture-selects %s when its node drag surface is clicked", tag => {
    document.body.innerHTML = `<${tag}></${tag}><p>end</p>`
    const widget = document.body.firstElementChild!
    $.selectElement(widget)
    editor.features.selection.processSelection()
    const surface = editor.appendix.querySelector('[part~="node-drag-surface"]')!

    surface.dispatchEvent(new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    // Browsers queue selectionchange after the native mouse default. Happy
    // DOM fires it synchronously, so defer that processing until after click.
    document.addEventListener("selectionchange", event => event.stopImmediatePropagation(), {capture: true, once: true})
    document.getSelection()?.setPosition(document.body, 0)
    surface.dispatchEvent(new MouseEvent("click", {bubbles: true, composed: true, cancelable: true}))

    expect(editor.features.selection.captureSelectedWidget).toBe(widget)
    expect(hasPresentationState(widget, "element-selected") && hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(editor.appendix.querySelector('[part~="node-drag-surface"]')).toBeNull()
    expect(editor.features.selection.isInDragSelection).toBe(false)
  })

  it.each(["test-widget", "svg"])("does not capture %s from a stale node drag surface", tag => {
    document.body.innerHTML = `<${tag}></${tag}><p>end</p>`
    const widget = document.body.firstElementChild!
    $.selectElement(widget)
    editor.features.selection.processSelection()
    const surface = editor.appendix.querySelector('[part~="node-drag-surface"]')!
    surface.dispatchEvent(new MouseEvent("pointerdown", {bubbles: true, composed: true}))
    widget.replaceWith(document.createElement("hr"))

    surface.dispatchEvent(new MouseEvent("click", {bubbles: true, composed: true}))

    expect(editor.features.selection.isCaptureSelection).toBe(false)
  })

  it.each(["test-widget", "svg"].flatMap(tag => ["pointercancel", "dragstart"].map(type => ({tag, type}))))("does not capture $tag after $type on its drag surface", ({tag, type}) => {
    document.body.innerHTML = `<${tag}></${tag}><p>end</p>`
    $.selectElement(document.body.firstElementChild!)
    editor.features.selection.processSelection()
    const surface = editor.appendix.querySelector('[part~="node-drag-surface"]')!
    surface.dispatchEvent(new MouseEvent("pointerdown", {bubbles: true, composed: true}))
    const data = new DataTransfer()
    surface.dispatchEvent(transferEvent(type, data))
    if(type === "dragstart") {
      expect(data.getData("application/x-webwriter-node")).toBeTruthy()
      surface.dispatchEvent(transferEvent("dragend", data))
    }

    surface.dispatchEvent(new MouseEvent("click", {bubbles: true, composed: true}))

    expect(editor.features.selection.isCaptureSelection).toBe(false)
  })

  it("uses the same HTML and innerText for native copy, programmatic copy and node drag", async () => {
    document.body.innerHTML = '<p class="authored" style="color: red"><b>hello</b><br>world</p><p>end</p>'
    const element = document.body.firstElementChild! as HTMLElement
    const {data, surface} = beginDrag(element)
    const copied = new DataTransfer()
    document.dispatchEvent(new ClipboardEvent("copy", {clipboardData: copied, cancelable: true}))
    await editor.features.manipulation.copy()
    const [item] = await navigator.clipboard.read()
    for(const type of ["text/html", "text/plain"]) {
      expect(data.getData(type)).toBe(copied.getData(type))
      expect(await (await item.getType(type)).text()).toBe(data.getData(type))
    }
    expect(data.getData("text/plain")).toBe(element.innerText)
    expect(data.getData("text/html")).toContain('class="authored"')
    expect(data.getData("text/html")).not.toContain("◆")
    expect(element.hasAttribute("draggable")).toBe(false)
    expect(document.body.contains(surface)).toBe(false)
    surface.dispatchEvent(transferEvent("dragend", data))
  })

  it.each(["paste", "drop", "beforeinput", "async paste"])("sanitizes and canonizes external %s", async method => {
    document.body.innerHTML = ""
    const data = new DataTransfer()
    const html = '<script>bad()</script><style>p{color:red}</style><dialog open><hgroup><p class="external" style="color:red" onclick="bad()"><strong>bold</strong> <em>italic</em> <strike>old</strike><span><abbr title="abbreviation"><small>plain</small></abbr></span><ruby>漢<rp>(</rp><rt>かん</rt><rp>)</rp></ruby><a href="javascript:bad()">link</a></p></hgroup></dialog><img src="photo.png" class="photo" style="width:10px">'
    data.setData("text/html", html)
    data.setData("text/plain", "fallback")
    $.selectDocumentStart()
    if(method === "drop") dropAt(data, document.body, 0)
    else if(method === "paste") document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, cancelable: true}))
    else if(method === "beforeinput") {
      const event = new InputEvent("beforeinput", {inputType: "insertFromPaste", cancelable: true})
      Object.defineProperty(event, "dataTransfer", {value: data})
      document.dispatchEvent(event)
    }
    else {
      await navigator.clipboard.write([new ClipboardItem({"text/html": html})])
      await editor.features.manipulation.paste()
    }
    expectBodyToBe('<p><b>bold</b> <i>italic</i> <s>old</s>plain漢<a>link</a></p><picture><img src="photo.png"></picture>')
  })

  it("removes marked Office spacer cells from pasted tables while retaining real blanks and spans", () => {
    document.body.innerHTML = "<p><br></p>"
    const data = new DataTransfer()
    data.setData("text/html", '<table><tbody><tr><td rowspan="2">First</td><td style="width:0;mso-cell-special:placeholder"><p><span>&nbsp;</span></p></td><td colspan="2">Merged</td></tr><tr><td style="MSO-CELL-SPECIAL : placeholder;"><o:p>&nbsp;</o:p></td><td></td><td>Last</td></tr></tbody></table>')
    $.move(document.querySelector("p")!)
    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, cancelable: true}))
    const table = document.querySelector("table")!
    expect(Array.from(table.rows, row => Array.from(row.cells, cell => cell.textContent))).toEqual([["First", "Merged"], ["", "Last"]])
    expect(table.rows[0].cells[0].rowSpan).toBe(2)
    expect(table.rows[0].cells[1].colSpan).toBe(2)
  })

  it("keeps nonempty marked cells and keeps placeholders in explicit HTML edits", () => {
    const html = '<table><tbody><tr><td style="mso-cell-special:placeholder"><p>&nbsp;</p></td><td style="mso-cell-special:placeholder"><p>Content</p></td></tr></tbody></table>'
    expect(editor.parseHTMLFragment(html).fragment.querySelectorAll("td")).toHaveLength(2)
    const transferred = editor.parseHTMLFragment(html, true).fragment
    expect(Array.from(transferred.querySelectorAll("td"), cell => cell.textContent)).toEqual(["Content"])
  })

  it.each(excludedMarkNames)("strips imported <%s> marks while preserving nested content", name => {
    const {fragment} = editor.parseHTMLFragment(`<p>before<${name} title="discard"><strong>keep</strong><sup>2</sup></${name}>after</p>`, true)
    expect(fragment.firstElementChild?.outerHTML).toBe('<p>before<b>keep</b><sup>2</sup>after</p>')
  })

  it("imports only ruby base content, including explicit and nested bases", () => {
    const {fragment} = editor.parseHTMLFragment('<p><ruby><rb><strong>漢</strong></rb><rb><ruby>字<rt>じ</rt></ruby></rb><rp>(</rp><rt><em>かんじ</em></rt><rp>)</rp><rtc><rt>characters</rt></rtc></ruby></p>', true)
    expect(fragment.firstElementChild?.outerHTML).toBe('<p><b>漢</b>字</p>')
  })

  it("strips marks in imported templates while preserving widget and foreign subtrees", () => {
    const {fragment} = editor.parseHTMLFragment('<template><p><span><abbr>plain</abbr></span></p></template><test-widget><span><abbr>widget</abbr></span></test-widget><p is="custom-text"><span>customized</span></p><svg><text><span>foreign</span></text></svg>', true, false)
    expect(fragment.querySelector("template")?.innerHTML).toBe('<p>plain</p>')
    expect(fragment.querySelector("test-widget")?.innerHTML).toBe('<span><abbr>widget</abbr></span>')
    expect(fragment.querySelector('[is="custom-text"]')?.innerHTML).toBe('<span>customized</span>')
    expect(fragment.querySelector("svg")?.innerHTML).toBe('<text><span>foreign</span></text>')
  })

  it("keeps explicit HTML edits intact when they contain excluded import marks", () => {
    const html = '<p><span style="color:red"><abbr title="meaning">text</abbr></span><ruby>漢<rt>かん</rt></ruby></p>'
    const {fragment} = editor.parseHTMLFragment(html)
    expect(fragment.firstElementChild?.outerHTML).toBe(html)
  })

  it("undoes and redoes imported content without restoring stripped markup", () => {
    const data = new DataTransfer()
    data.setData("text/html", '<dialog><hgroup><p><span><small>plain</small></span><ruby>漢<rt>かん</rt></ruby></p></hgroup></dialog>')
    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, cancelable: true}))
    editor.doc.syncFromDOM()
    expectBodyToBe('<p>plain漢</p>')
    editor.doc.undo()
    expectBodyToBe('<p></p>')
    editor.doc.redo()
    expectBodyToBe('<p>plain漢</p>')
    expect(editor.doc.body.toString()).not.toMatch(/<(dialog|hgroup|span|small|ruby|rt)[ >]/)
  })

  it.each(["paste", "drop"])("preserves nested widget editing attributes on native %s", async method => {
    const data = new DataTransfer()
    data.setData("text/html", '<section><demo-widget contenteditable="false"><nested-widget></nested-widget></demo-widget><div is="custom-widget" contenteditable="plaintext-only"></div></section>')
    if(method === "drop") dropAt(data, document.body, 0)
    else document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, cancelable: true}))
    await new Promise(resolve => setTimeout(resolve, 0))

    const widgets = document.querySelectorAll("demo-widget, nested-widget, [is]")
    expect(widgets).toHaveLength(3)
    expect(widgets[0]).toHaveAttribute("contenteditable", "false")
    expect(widgets[1]).not.toHaveAttribute("contenteditable")
    expect(widgets[2]).toHaveAttribute("contenteditable", "plaintext-only")
    expect(editor.toHTML(true)).toContain('<demo-widget contenteditable="false"><nested-widget></nested-widget></demo-widget>')
    expect(editor.toHTML(true)).toContain('<div is="custom-widget" contenteditable="plaintext-only"></div>')
  })

  it("sanitizes widget and template contents without canonizing a widget's private structure", () => {
    const {fragment} = editor.parseHTMLFragment('<test-widget class="external"><strong style="color:red">keep alias</strong><script>bad()</script><template><style>bad</style><span class="external" onclick="bad()">safe</span></template></test-widget>', true)
    const widget = fragment.querySelector("test-widget")!
    expect(widget.outerHTML).toBe('<test-widget><strong>keep alias</strong><template><span>safe</span></template></test-widget>')
  })

  it.each([false, true])("preserves installed quiz subtrees despite editing metadata (transfer=%s)", transfer => {
    editor.schema.extendWidgets([
      {tagName: "webwriter-task", editingConfig: {content: "webwriter-task-prompt webwriter-mark"}},
      {tagName: "webwriter-task-prompt", editingConfig: {group: "", content: "p+"}},
      {tagName: "webwriter-mark", editingConfig: {group: "answer", content: "(text | br | wbr)*"}},
    ])
    const html = '<webwriter-task contenteditable="false">\n  <webwriter-task-prompt slot="prompt" contenteditable="plaintext-only"><p>Question</p></webwriter-task-prompt>\n  <!--keep--><webwriter-mark contenteditable="true"><p>Answer</p><svg viewBox="0 0 1 1"><path d="M0 0"></path></svg></webwriter-mark>\n</webwriter-task>'
    const {fragment} = editor.parseHTMLFragment(html, transfer)

    expect(fragment.querySelector("webwriter-task")).toHaveAttribute("contenteditable", "false")
    expect(fragment.querySelector("webwriter-task-prompt")).toHaveAttribute("contenteditable", "plaintext-only")
    expect(fragment.querySelector("webwriter-mark")).toHaveAttribute("contenteditable", "true")
    expect(fragment.querySelector("[class]")).toBeNull()
    editor.clearEditingArtifacts(fragment)
    expect(fragment.firstElementChild?.outerHTML).toBe(html)
    expect(fragment.querySelector("svg")?.namespaceURI).toBe("http://www.w3.org/2000/svg")
  })

  it("preserves customized built-in widget editing attributes while sanitizing active markup", () => {
    const {fragment} = editor.parseHTMLFragment('<div is="custom-quiz" contenteditable="plaintext-only"><span><section>Widget layout</section></span><script>bad()</script></div>')
    expect(fragment.firstElementChild?.outerHTML).toBe('<div is="custom-quiz" contenteditable="plaintext-only"><span><section>Widget layout</section></span></div>')
  })

  it.each(documentSectionNames)("unwraps external <%s> sections while preserving non-section content", name => {
    const {fragment} = editor.parseHTMLFragment(`<${name} id="wrapper"><p>first</p><!--keep--><p><strong>second</strong></p></${name}>`, true)
    const container = document.createElement("div")
    container.append(fragment)
    expect(container.innerHTML).toBe('<p>first</p><!--keep--><p><b>second</b></p>')
  })

  it.each(["paste", "drop", "async paste"])("flattens nested external sections and retains picture captions on %s", async method => {
    document.body.innerHTML = ""
    const html = '<article><div><h2>Title</h2><section><p><strong>Bold</strong></p></section><figure><img src="photo.png"><figcaption><em>Caption</em></figcaption></figure><blockquote><ul><li>Item</li></ul></blockquote></div></article>'
    const data = new DataTransfer()
    data.setData("text/html", html)
    $.selectDocumentStart()
    if(method === "drop") dropAt(data, document.body, 0)
    else if(method === "paste") document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, cancelable: true}))
    else {
      await navigator.clipboard.write([new ClipboardItem({"text/html": html})])
      await editor.features.manipulation.paste()
    }
    expectBodyToBe('<h2 id="title">Title</h2><p><b>Bold</b></p><picture><img src="photo.png"></picture><p><i>Caption</i></p><ul><li>Item</li></ul>')
  })

  it.each(["paste", "clipboard", "drop"])("unwraps forms and extracts control values on %s", async method => {
    document.body.replaceChildren()
    $.selectDocumentStart()
    const html = '<form><fieldset><legend>Contact</legend><p>Before <label>Name <input value="Ada &amp; Bob"></label> after <textarea>Notes</textarea> <button><strong>Send</strong></button></p><p><select><optgroup label="Choices"><option value="a">Alpha</option><option value="b"></option></optgroup></select> <output>42</output> <meter value="3"></meter> <progress value="7"></progress></p></fieldset></form>'
    const data = new DataTransfer()
    data.setData("text/html", html)
    if(method === "drop") dropAt(data, document.body, 0)
    else if(method === "paste") document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, cancelable: true}))
    else {
      await navigator.clipboard.write([new ClipboardItem({"text/html": html})])
      await editor.features.manipulation.paste()
    }
    expectBodyToBe('<p>Contact</p><p>Before Name Ada &amp; Bob after Notes <b>Send</b></p><p>Alphab 42 3 7</p>')
    expect(document.body.querySelector('form,fieldset,legend,label,input,textarea,button,select,optgroup,option,output,meter,progress')).toBeNull()
  })

  it("keeps widget-owned sections atomic while unwrapping their external containers", () => {
    const {fragment} = editor.parseHTMLFragment('<div><test-widget contenteditable="false"><section><div>widget structure</div></section></test-widget></div>', true)
    expect(fragment.firstElementChild?.outerHTML).toBe('<test-widget contenteditable="false"><section><div>widget structure</div></section></test-widget>')
    expect(fragment.childNodes).toHaveLength(1)
  })

  it.each(["inline", "block"])("adapts a %s formula on paste and external drop", display => {
    for(const method of ["paste", "drop"]) for(const inline of [true, false]) {
      document.body.innerHTML = "<p>target</p>"
      const target = inline ? document.querySelector("p")!.firstChild! : document.body
      const data = new DataTransfer()
      data.setData("text/html", `<math display="${display}"><mi>x</mi></math>`)
      // Happy DOM does not switch namespaces when parsing MathML in HTML.
      const parse = editor.parseHTMLFragment.bind(editor)
      const parser = vi.spyOn(editor, "parseHTMLFragment").mockImplementation((...args) => {
        const result = parse(...args)
        for(const original of Array.from(result.fragment.querySelectorAll("math"))) {
          const math = document.createElementNS("http://www.w3.org/1998/Math/MathML", "math")
          math.setAttribute("display", original.getAttribute("display")!)
          const token = document.createElementNS(math.namespaceURI, "mi")
          token.textContent = "x"
          math.append(token)
          original.replaceWith(math)
        }
        return result
      })
      $.move(target, 1)
      if(method === "drop") dropAt(data, target, 1)
      else document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, cancelable: true}))
      parser.mockRestore()
      const math = document.querySelector("math")!
      const remainsInline = method === "paste" || inline && display !== "block"
      expect(math.getAttribute("display")).toBe(remainsInline ? "inline" : "block")
      expect(math.parentElement?.localName).toBe(remainsInline ? "p" : "body")
    }
  })

  it.each(["paste", "beforeinput", "async"])("pastes a block formula inline in an empty document via %s", async method => {
    document.body.replaceChildren()
    $.move(document.body, 0)
    const html = '<math display="block"><mi>x</mi></math>'
    const parse = editor.parseHTMLFragment.bind(editor)
    const parser = vi.spyOn(editor, "parseHTMLFragment").mockImplementation((...args) => {
      const result = parse(...args)
      for(const original of Array.from(result.fragment.querySelectorAll("math"))) {
        const math = mathElement("math", mathElement("mi", "x"))
        math.setAttribute("display", "block")
        original.replaceWith(math)
      }
      return result
    })
    const data = new DataTransfer()
    data.setData("text/html", html)
    if(method === "async") {
      await navigator.clipboard.write([new ClipboardItem({"text/html": html})])
      await editor.features.manipulation.paste()
    }
    else if(method === "beforeinput") document.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertFromPaste", dataTransfer: data, bubbles: true, cancelable: true}))
    else document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
    parser.mockRestore()
    expectBodyToBe('<p><math display="inline"><mi>x</mi></math></p>')
  })

  it.each(["inline", "block", "missing"])("pastes an externally prepared %s formula without a slot wrapper", display => {
    document.body.innerHTML = '<p>target</p>'
    $.move(document.body, 1)
    const prepare = editor.prepareHTMLFragment.bind(editor)
    const spy = vi.spyOn(editor, "prepareHTMLFragment").mockImplementation((fragment, ...args) => {
      for(const original of Array.from(fragment.querySelectorAll("math"))) {
        const math = mathElement("math", mathElement("mrow", mathElement("mfrac", mathElement("mrow", mathElement("mn", "1")), mathElement("mrow", mathElement("mn", "2")))))
        if(display !== "missing") math.setAttribute("display", display)
        original.replaceWith(math)
      }
      return prepare(fragment, ...args)
    })
    const data = new DataTransfer()
    data.setData("text/html", display === "missing" ? '<math><mi>x</mi></math>' : `<p><br><math display="${display}"><mi>x</mi></math></p>`)
    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
    spy.mockRestore()
    expectBodyToBe(`<p>target</p><p>${display === "missing" ? "" : "<br>"}<math display="inline"><mrow><mfrac><mrow><mn>1</mn></mrow><mrow><mn>2</mn></mrow></mfrac></mrow></math></p>`)
  })

  it.each([0, 1].flatMap(offset => [false, true].map(marked => ({offset, marked}))))("pastes a formula at offset $offset in an empty paragraph (marked=$marked)", ({offset, marked}) => {
    document.body.innerHTML = `<p>target</p><p><br${marked ? ' class="◆ ◆gap-before-selected"' : ""}></p>`
    const paragraph = document.body.lastElementChild!
    $.move(paragraph, offset)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const prepare = editor.prepareHTMLFragment.bind(editor)
    const spy = vi.spyOn(editor, "prepareHTMLFragment").mockImplementation((fragment, ...args) => {
      for(const original of Array.from(fragment.querySelectorAll("math"))) {
        original.replaceWith(mathElement("math", mathElement("mrow", mathElement("mfrac", mathElement("mrow", mathElement("mn", "1")), mathElement("mrow", mathElement("mn", "2"))))))
      }
      return prepare(fragment, ...args)
    })
    const data = new DataTransfer()
    data.setData("text/html", '<math><mrow><mfrac><mrow><mn>1</mn></mrow><mrow><mn>2</mn></mrow></mfrac></mrow></math>')
    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
    spy.mockRestore()
    expect(document.querySelector("slot")).toBeNull()
    expect(paragraph.querySelector('math[display="inline"]')).not.toBeNull()
    expect(paragraph.querySelector("br")).toBeNull()
    expect(document.body.lastElementChild).toBe(paragraph)
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expectBodyToBe('<p>target</p><p><br></p>')
    editor.doc.redo()
    expect(document.querySelector("p:last-child br")).toBeNull()
    expect(document.querySelector('p:last-child math[display="inline"]')).not.toBeNull()
  })

  it("preserves an authored line break when pasting a formula into nonempty text", () => {
    document.body.innerHTML = '<p>before<br>after</p>'
    const paragraph = document.querySelector("p")!
    $.move(paragraph, 1)
    const parse = editor.parseHTMLFragment.bind(editor)
    const spy = vi.spyOn(editor, "parseHTMLFragment").mockImplementation((...args) => {
      const result = parse(...args)
      result.fragment.querySelector("math")?.replaceWith(mathElement("math", mathElement("mi", "x")))
      return result
    })
    const data = new DataTransfer()
    data.setData("text/html", '<math><mi>x</mi></math>')
    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
    spy.mockRestore()
    expect(paragraph.querySelector("br")).not.toBeNull()
    expect(paragraph.querySelector('math[display="inline"]')).not.toBeNull()
  })

  it.each([false, true])("adapts internal formula moves and copies to their destination (copy=%s)", copy => {
    document.body.innerHTML = "<p>target</p>"
    const math = document.createElementNS("http://www.w3.org/1998/Math/MathML", "math")
    const token = document.createElementNS(math.namespaceURI, "mi")
    token.textContent = "x"
    math.append(token)
    math.setAttribute("display", "block")
    document.body.append(math)
    const {data} = beginDrag(math)
    dropAt(data, document.querySelector("p")!.firstChild!, 3, {ctrlKey: copy})
    const displayed = document.querySelector("p")!.nextElementSibling!
    expect(displayed.localName).toBe("math")
    expect(displayed.getAttribute("display")).toBe("block")
    expect(displayed === math).toBe(!copy)
    const next = beginDrag(displayed)
    dropAt(next.data, document.body, 0)
    expect(document.body.firstElementChild).toBe(displayed)
    expect(displayed.getAttribute("display")).toBe("block")
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("unwraps explicit generic sections and preserves widget internals on node drops", () => {
    const {fragment} = editor.parseHTMLFragment('<div><section><p>authored</p></section></div>')
    expect(fragment.firstElementChild?.outerHTML).toBe('<p>authored</p>')
    document.body.innerHTML = '<test-widget><div><section>authored</section></div></test-widget><p>target</p>'
    const widget = document.body.firstElementChild!
    const {data} = beginDrag(widget)
    dropAt(data, document.body, 2)
    expect(document.body.lastElementChild).toBe(widget)
    expect(widget.innerHTML).toBe('<div><section>authored</section></div>')
  })

  it.each(["static", "relative", "absolute", "fixed", "sticky"])("drops a widget with %s positioning into flow between irregular siblings and supports collaboration undo/redo", position => {
    document.body.innerHTML = '<blockquote><p>first</p><!--keep--><test-widget class="authored" style="color:red"><strong>unchanged</strong></test-widget><p>last</p></blockquote>'
    const widget = document.querySelector("test-widget")!
    const quote = document.querySelector("blockquote")!
    const style = (widget as HTMLElement).style
    style.setProperty("position", position, "important")
    style.width = "80px"
    style.setProperty("inset", "30px")
    const originalStyle = widget.getAttribute("style")
    const clicked = vi.fn()
    widget.addEventListener("custom-action", clicked)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const {data} = beginDrag(widget)
    expect(dropAt(data, quote, 0).defaultPrevented).toBe(true)
    expect(quote.firstElementChild).toBe(widget)
    widget.dispatchEvent(new Event("custom-action"))
    expect(clicked).toHaveBeenCalledOnce()
    expect(widget.querySelector("strong")).not.toBeNull()
    expect(widget).toHaveClass("authored")
    expect(style.color).toBe("red")
      expect(style.position).toBe(position)
    expect(style.width).toBe("80px")
    expect(style.getPropertyValue("inset")).toBe("30px")
    expect(style.maxWidth).toBe("")
    expect(style.float).toBe("")
    editor.doc.syncFromDOM()
    const droppedStyle = widget.getAttribute("style")
    expect(editor.doc.body.toString()).not.toContain("◆")
    expect(editor.doc.body.toString()).not.toContain("node-drag-surface")
    expect(editor.toHTML(true)).not.toContain("◆")
    editor.doc.undo()
    expect(document.querySelector("blockquote")!.childNodes[2].nodeName).toBe("TEST-WIDGET")
    expect(document.querySelector("test-widget")!.getAttribute("style")).toBe(originalStyle)
    editor.doc.redo()
    expect(document.querySelector("blockquote")!.firstElementChild!.nodeName).toBe("TEST-WIDGET")
    expect(document.querySelector("test-widget")!.getAttribute("style")).toBe(droppedStyle)
  })

  it.each(["blockquote", "svg"])("clears float and margin while preserving other styles and descendants on a gap drop of %s", tag => {
    document.body.innerHTML = `<${tag} style="position: absolute !important; inset: 30px 40px; inset-block: 10px 20px; inset-inline: 5px 15px; width: 80px; height: 50px; min-width: 20px; max-width: 100px; min-height: 30px; max-height: 90px; inline-size: 80px; block-size: 50px; min-inline-size: 20px; max-inline-size: 100px; min-block-size: 30px; max-block-size: 90px; aspect-ratio: 2; float: left; z-index: 7; transform: translateX(10px); translate: 5px; rotate: 15deg; scale: 2; color: red; margin: 8px; --authored: value"><unfamiliar-node style="position: absolute; width: 12px">keep</unfamiliar-node></${tag}><p>end</p>`
    const source = document.body.firstElementChild! as HTMLElement | SVGSVGElement
    const child = source.firstElementChild!
    const content = source.innerHTML
    const {data} = beginDrag(source)

    dropAt(data, document.body, 2)

    expect(document.body.lastElementChild).toBe(source)
    expect(source.style.position).toBe("absolute")
    expect(source.style.width).toBe("80px")
    expect(source.style.maxWidth).toBe("100px")
    expect(source.style.float).toBe("")
    expect(source.style.color).toBe("red")
    expect(source.style.margin).toBe("")
    expect(source.style.getPropertyValue("--authored")).toBe("value")
    expect(source.firstElementChild).toBe(child)
    expect(editor.toHTML(true)).toContain(content)
  })

  it.each(["static", "fixed"])("lets destination stylesheet positioning apply when dropping a %s element", position => {
    const sheet = document.createElement("style")
    sheet.textContent = `.drop-positioned { position: ${position} !important } blockquote > .drop-positioned { position: sticky !important }`
    document.head.append(sheet)
    try {
      document.body.innerHTML = '<p class="drop-positioned" style="width: 80px; height: 50px; inset: 30px">source</p><blockquote><p>target</p></blockquote>'
      const source = document.body.firstElementChild!
      const quote = document.querySelector("blockquote")!
      expect(getComputedStyle(source).position).toBe(position)
      const {data} = beginDrag(source)

      dropAt(data, quote, 1)

      expect(quote.lastElementChild).toBe(source)
      expect((source as HTMLElement).style.width).toBe("80px")
      expect((source as HTMLElement).style.height).toBe("50px")
      expect((source as HTMLElement).style.getPropertyValue("inset")).toBe("30px")
      expect((source as HTMLElement).style.maxWidth).toBe("")
      expect((source as HTMLElement).style.float).toBe("")
      expect(getComputedStyle(source).position).toBe("sticky")
      expect(source).toHaveClass("drop-positioned")
    }
    finally { sheet.remove() }
  })

  it("preserves inline dimensions and caps width on a dropped element", () => {
    document.body.innerHTML = '<p style="width: 80px; height: 50px; max-inline-size: 100px">source</p><p>end</p>'
    const source = document.body.firstElementChild!
    const {data} = beginDrag(source)

    dropAt(data, document.body, 2)

    expect(document.body.lastElementChild).toBe(source)
    expect((source as HTMLElement).style.width).toBe("80px")
    expect((source as HTMLElement).style.height).toBe("50px")
    expect((source as HTMLElement).style.maxInlineSize).toBe("100px")
    expect((source as HTMLElement).style.maxWidth).toBe("")
    expect((source as HTMLElement).style.float).toBe("")
  })

  it.each(["ctrlKey", "altKey"])("floats only the dropped copy when %s is pressed", modifier => {
    document.body.innerHTML = '<p style="position: fixed; left: 30px; top: 40px; width: 80px; height: 50px">source</p><p>end</p>'
    const source = document.body.firstElementChild!
    const originalStyle = source.getAttribute("style")
    const {data} = beginDrag(source)

    dropAt(data, document.body, 2, {[modifier]: true})

    const copy = document.body.lastElementChild!
    expect(copy).not.toBe(source)
    expect(copy.textContent).toBe("source")
    expect((copy as HTMLElement).style.position).toBe("fixed")
    expect((copy as HTMLElement).style.maxWidth).toBe("")
    expect((copy as HTMLElement).style.float).toBe("")
    expect(document.body.firstElementChild).toBe(source)
    expect(source.getAttribute("style")).toBe(originalStyle)
  })

  it("keeps positioning changed during drag when applying native float", () => {
    document.body.innerHTML = '<p>source</p><p>end</p>'
    const source = document.body.firstElementChild! as HTMLElement
    const {data} = beginDrag(source)
    source.style.position = "absolute"
    source.style.width = "120px"

    dropAt(data, document.body, 2)

    expect(document.body.lastElementChild).toBe(source)
    expect(source.style.position).toBe("absolute")
    expect(source.style.width).toBe("120px")
    expect(source.style.maxWidth).toBe("")
    expect(source.style.float).toBe("")
  })

  it.each(["cancel", "self", "disconnected"])("preserves positioning when a drop ends with %s", ending => {
    document.body.innerHTML = '<blockquote style="position: absolute; left: 30px; top: 40px; width: 80px; height: 50px"><p>source</p></blockquote><p>end</p>'
    const source = document.body.firstElementChild!
    const originalStyle = source.getAttribute("style")
    const {data, surface} = beginDrag(source)
    if(ending === "cancel") surface.dispatchEvent(transferEvent("dragend", data))
    else if(ending === "self") dropAt(data, source.firstChild!, 0)
    else {
      source.replaceWith(document.createElement("hr"))
      dropAt(data, document.body, 2)
    }

    expect(source.getAttribute("style")).toBe(originalStyle)
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    if(ending === "disconnected") expect(document.body.firstElementChild!.localName).toBe("hr")
    else expect(document.body.firstElementChild).toBe(source)
  })

  it("unwraps generic sections in an external drop with spoofed editor data", () => {
    document.body.innerHTML = ""
    const data = new DataTransfer()
    data.setData("application/x-webwriter-node", "untrusted")
    data.setData("text/html", '<main><div><p class="external" style="color:red"><strong>safe</strong><script>bad()</script></p></div></main>')
    dropAt(data, document.body, 0)
    expectBodyToBe("<p><b>safe</b></p>")
  })

  it("rejects drops into the dragged node and does not delete a concurrently replaced source", () => {
    document.body.innerHTML = '<test-widget><p>source</p></test-widget><p>end</p>'
    const source = document.body.firstElementChild!
    let {data} = beginDrag(source)
    dropAt(data, source.firstChild!, 0)
    expectBodyToBe('<test-widget><p>source</p></test-widget><p>end</p>')
    ;({data} = beginDrag(source))
    source.replaceWith(document.createElement("hr"))
    dropAt(data, document.body, 2)
    expectBodyToBe('<hr><p>end</p>')
  })

  it("copies on a modified internal drop and keeps plain text literal on external drop", () => {
    document.body.innerHTML = '<p class="authored">source</p>'
    const source = document.body.firstElementChild!
    const {data} = beginDrag(source)
    dropAt(data, document.body, 1, {ctrlKey: true})
    const copy = document.body.lastElementChild as HTMLElement
    expect(copy).toHaveClass("authored")
    expect(copy.textContent).toBe("source")
    expect(copy.style.maxWidth).toBe("")
    expect(copy.style.float).toBe("")
    expect(document.body.firstElementChild).toBe(source)
    const plain = new DataTransfer()
    plain.setData("text/plain", "<b>literal</b>\nnext")
    dropAt(plain, document.body, 2)
    expect(document.body.lastElementChild!.innerHTML).toBe('&lt;b&gt;literal&lt;/b&gt;<br>next')
  })

  it("removes the drag surface on deselection and disable", () => {
    document.body.innerHTML = '<p>source</p>'
    const {surface, data} = beginDrag(document.body.firstElementChild!)
    surface.dispatchEvent(transferEvent("dragend", data))
    $.move(document.body.firstElementChild!.firstChild!, 1)
    editor.features.selection.processSelection()
    expect(editor.appendix.querySelector('[part~="node-drag-surface"]')).toBeNull()
    beginDrag(document.body.firstElementChild!)
    editor.features.manipulation.disable()
    editor.features.selection.processSelection()
    expect(editor.appendix.querySelector('[part~="node-drag-surface"]')).toBeNull()
    editor.features.manipulation.enable()
  })

  it.each(["p", "h2", "table", "test-widget", "svg"])("keeps %s drag hit areas in the appendix and out of shared HTML", tag => {
    document.body.innerHTML = tag === "table" ? "<table><tbody><tr><td>source</td></tr></tbody></table>" : `<${tag}>source</${tag}>`
    const source = document.body.firstElementChild!
    const {surface, data} = beginDrag(source)
    expect(surface.style.clipPath !== "").toBe(["p", "h2", "table"].includes(tag))
    expect(surface.getRootNode()).toBe(editor.appendix)
    expect(data.getData("text/html")).not.toContain("clip-path")
    expect(source.getAttribute("style")).toBeNull()
    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).not.toContain("clip-path")
    expect(editor.toHTML(true)).not.toContain("clip-path")
    surface.dispatchEvent(transferEvent("dragend", data))
    $.move(document.body, 0)
    editor.features.selection.processSelection()
    expect(surface.isConnected).toBe(false)
  })

  it("accepts external drops over the selection's drag surface", () => {
    document.body.innerHTML = '<p>selected</p><p>end</p>'
    $.selectElement(document.body.firstElementChild!)
    editor.features.selection.processSelection()
    const surface = editor.appendix.querySelector('[part~="node-drag-surface"]')!
    const data = new DataTransfer()
    data.setData("text/html", '<p class="external"><em>safe</em><script>bad()</script></p>')
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: document.body, offset: 1})
    const over = transferEvent("dragover", data)
    surface.dispatchEvent(over)
    expect(over.defaultPrevented).toBe(true)
    surface.dispatchEvent(transferEvent("drop", data))
    expectBodyToBe('<p>selected</p><p><i>safe</i></p><p>end</p>')
  })

  it("moves a paragraph into a list item's flow content without rebuilding the list", () => {
    document.body.innerHTML = '<p>source</p><ul><li>target</li></ul>'
    const paragraph = document.body.firstElementChild as HTMLParagraphElement
    const list = document.querySelector("ul")!
    const item = document.querySelector("li")!
    vi.spyOn(item, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 90, 30))
    const {data} = beginDrag(paragraph)
    dropAt(data, item.firstChild!, 3, {clientX: 145, clientY: 15})
    expect(document.body.firstElementChild).toBe(list)
    expect(item.children[0]).toBe(paragraph)
    expect(paragraph.style.float).toBe("")
    expectBodyToBe('<ul><li>tar<p>source</p>get</li></ul>')
  })

  it.each([
    {operation: "move", position: "before"},
    {operation: "move", position: "after"},
    {operation: "copy", position: "before"},
    {operation: "copy", position: "after"},
  ] as const)("$operation reorders the owning list item to $position when dragging its paragraph", ({operation, position}) => {
    const copy = operation === "copy"
    document.body.innerHTML = '<ol id="ordered" data-authored="keep" style="list-style-type: lower-alpha"><li id="first"><p>first</p></li><li id="middle"><p>middle</p></li><li id="last"><p>last <x-note></x-note></p></li></ol>'
    const list = document.querySelector("ol")!
    const first = list.querySelector("#first")!
    const middle = list.querySelector("#middle")!
    const last = list.querySelector("#last")!
    const source = last.querySelector("p")!
    const custom = source.querySelector("x-note")!
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    vi.spyOn(editor.features.manipulation, "floatDropTarget").mockReturnValue(null)
    vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 100, 20))
    const {data} = beginDrag(source)

    dropAt(data, first.querySelector("p")!.firstChild!, 2, {clientY: position === "before" ? 5 : 15, ctrlKey: copy})

    const movedItem = Array.from(list.children).find(item => item.querySelector("p")?.textContent?.startsWith("last"))!
    expect(Array.from(list.children).map(item => item.textContent)).toEqual(copy
      ? position === "before" ? ["last ", "first", "middle", "last "] : ["first", "last ", "middle", "last "]
      : position === "before" ? ["last ", "first", "middle"] : ["first", "last ", "middle"])
    if(copy) expect(movedItem).toBeInstanceOf(HTMLLIElement)
    else expect(movedItem).toBe(last)
    expect(document.querySelector("ol")).toBe(list)
    expect(list.getAttribute("data-authored")).toBe("keep")
    expect(list.style.listStyleType).toBe("lower-alpha")
    expect(last.querySelector("p")).toBe(source)
    expect(source.querySelector("x-note")).toBe(custom)
    if(copy) {
      expect(movedItem).not.toBe(last)
      expect(movedItem.querySelector("x-note")).not.toBe(custom)
    }
    else {
      editor.doc.syncFromDOM()
      const changed = editor.toHTML(true)
      editor.doc.undo()
      expect(editor.toHTML(true)).toBe(original)
      editor.doc.redo()
      expect(editor.toHTML(true)).toBe(changed)
    }
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.toHTML(true)).not.toContain("◆")
    expect(editor.features.manipulation.draggedElement).toBeNull()
  })

  it("previews text and gap drop positions without changing a backward selection", () => {
    document.body.innerHTML = '<p>first</p><p>last</p>'
    const text = document.querySelector("p")!.firstChild!
    $.selectRange(text, 4, text, 1)
    const data = new DataTransfer()
    data.setData("text/plain", "inserted")
    const point = vi.spyOn($, "pointFromCoords").mockReturnValue({node: text, offset: 2})
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 30, 0, 18))
    document.body.dispatchEvent(transferEvent("dragover", data))
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(4)
    expect($.focusOffset).toBe(1)
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(true)
    const caret = editor.appendix.querySelector<HTMLElement>('[part~="drop-range-caret"]')!
    expect(caret.style.left).toBe("20px")
    expect(caret.style.top).toBe("30px")
    expect(caret.style.height).toBe("18px")

    point.mockReturnValue({node: document.body, offset: 1})
    document.body.dispatchEvent(transferEvent("dragover", data))
    expect($.anchorOffset).toBe(4)
    expect($.focusOffset).toBe(1)
    expect(caret.getAttribute("part")).toContain("drop-range-gap")
    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).not.toContain("◆drop-selection-active")
    expect(editor.toHTML(true)).not.toContain("◆drop-selection-active")
    document.body.dispatchEvent(transferEvent("drop", data))
    expectBodyToBe('<p>first</p><p>inserted</p><p>last</p>')
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(caret.isConnected).toBe(false)
  })

  it("hides the native caret of the selection, not of every element, while a drop position is shown", () => {
    document.body.innerHTML = "<p>first</p><p>second</p><p>third</p><p>far</p>"
    const [first, second, , far] = Array.from(document.body.children)
    // Rendered text has client rects in a browser; happy-dom reports none.
    vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function(this: Range) {
      return (/[^ \t\n\r\f]/.test(this.startContainer.textContent ?? "") ? [new DOMRect(0, 0, 10, 10)] : []) as unknown as DOMRectList
    })
    const hosts = () => presentationStateElements(document, "drop-caret-host")
    $.move(first.firstChild!, 2)
    const data = new DataTransfer()
    data.setData("text/plain", "inserted")
    const point = vi.spyOn($, "pointFromCoords").mockReturnValue({node: far.firstChild!, offset: 1})
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 30, 0, 18))
    expect(hosts()).toEqual([])

    document.body.dispatchEvent(transferEvent("dragover", data))
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(true)
    // The caret stays in the first paragraph: only its color is at stake.
    expect(hosts()).toEqual([first])
    expect(hasPresentationState(document.body, "drop-caret-host")).toBe(false)
    expect(hasPresentationState(far, "drop-caret-host")).toBe(false)

    // The same selection is not resolved again on the next dragover.
    const rects = vi.mocked(Range.prototype.getClientRects).mock.calls.length
    document.body.dispatchEvent(transferEvent("dragover", data))
    expect(vi.mocked(Range.prototype.getClientRects).mock.calls.length).toBe(rects)

    // Another editing source moves the selection during the drag.
    $.move(second.firstChild!, 1)
    document.body.dispatchEvent(transferEvent("dragover", data))
    expect(hosts()).toEqual([second])

    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).not.toMatch(/caret-host|◆/)
    expect(editor.toHTML(true)).not.toMatch(/caret-host|◆/)

    // Leaving the document clears the hosts with the drop position.
    document.body.dispatchEvent(transferEvent("dragover", data))
    document.dispatchEvent(Object.assign(transferEvent("dragleave", data), {clientX: -1, clientY: -1}))
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(hosts()).toEqual([])

    // Without rendered content near the selection the old scope applies.
    vi.mocked(Range.prototype.getClientRects).mockImplementation(() => [] as unknown as DOMRectList)
    point.mockReturnValue({node: far.firstChild!, offset: 1})
    document.body.dispatchEvent(transferEvent("dragover", data))
    expect(hosts()).toEqual([document.body])
    document.body.dispatchEvent(transferEvent("drop", data))
    expect(hosts()).toEqual([])
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.toHTML(true)).not.toMatch(/caret-host|◆/)
  })

  it.each([
    ["p", "p"], ["p", "h1"], ["h2", "p"], ["h3", "h4"], ["h5", "h6"],
  ].flatMap(([sourceTag, targetTag]) => [0, 3, 6].map(offset => ({sourceTag, targetTag, offset}))))(
    "joins a dragged $sourceTag into $targetTag at offset $offset", ({sourceTag, targetTag, offset}) => {
      document.body.innerHTML = `<${sourceTag}>source</${sourceTag}><blockquote><!--keep--><${targetTag} id="target" title="authored">target</${targetTag}></blockquote>`
      const source = document.body.firstElementChild!, target = document.querySelector("#target")!
      const quote = target.parentElement!, comment = quote.firstChild
      editor.doc.syncFromDOM(); editor.doc.stopCapturing()
      const original = editor.toHTML(true)
      const {data} = beginDrag(source)
      dropAt(data, target.firstChild!, offset)
      expect(target.textContent).toBe("target".slice(0, offset) + "source" + "target".slice(offset))
      expect(source.isConnected).toBe(false)
      expect(document.body.children).toHaveLength(1)
      expect(target.parentElement).toBe(quote)
      expect(quote.firstChild).toBe(comment)
      expect(target.getAttribute("title")).toBe("authored")
      expect(target.children).toHaveLength(0)
      expect($.range.collapsed).toBe(true)
      expect(target.contains($.anchor)).toBe(true)
      expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
      editor.doc.syncFromDOM()
      const changed = editor.toHTML(true)
      expect(changed).not.toContain("◆")
      expect(editor.doc.body.toString()).not.toContain("◆")
      editor.doc.undo()
      expect(editor.toHTML(true)).toBe(original)
      editor.doc.redo()
      expect(editor.toHTML(true)).toBe(changed)
    },
  )

  it.each(["move", "ctrlKey", "altKey"])("preserves live inline content when joining text with %s", operation => {
    document.body.innerHTML = '<h2><b>source</b><!--keep--><x-note data-authored="keep"></x-note></h2><section><p><i>target</i></p></section>'
    const source = document.querySelector("h2")!, target = document.querySelector("p")!, mark = target.firstElementChild!
    const {data} = beginDrag(source)
    // A widget or remote update can change the source after dragstart.
    source.querySelector("b")!.textContent = "updated"
    const children = Array.from(source.childNodes)
    dropAt(data, mark.firstChild!, 3, operation === "move" ? {} : {[operation]: true})
    expect(cloneWithoutEditorMarkers(target, true).innerHTML).toBe('<i>tar<b>updated</b><!--keep--><x-note data-authored="keep"></x-note>get</i>')
    expect(target.firstElementChild).toBe(mark)
    const moved = Array.from(mark.childNodes).slice(1, 4)
    if(operation === "move") {
      moved.forEach((node, index) => expect(node).toBe(children[index]))
      expect(source.isConnected).toBe(false)
    }
    else {
      expect(source.isConnected).toBe(true)
      expect(Array.from(source.childNodes)).toEqual(children)
      moved.forEach((node, index) => expect(node).not.toBe(children[index]))
    }
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["source", "target"])("joins text when the %s block is empty", empty => {
    document.body.innerHTML = `<h2>${empty === "source" ? "" : "source"}</h2><p>${empty === "target" ? "" : "target"}</p>`
    const source = document.querySelector("h2")!, target = document.querySelector("p")!
    const {data} = beginDrag(source)
    dropAt(data, target, target.childNodes.length)
    expect(Array.from(document.body.children)).toEqual([target])
    expect(target.textContent).toBe(empty === "source" ? "target" : "source")
    expect(target.contains($.anchor)).toBe(true)
  })

  it("previews a text caret for a paragraph dropped into another paragraph", () => {
    document.body.innerHTML = '<p>source</p><p>target</p>'
    const source = document.body.firstElementChild!
    const target = document.body.lastElementChild!
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 90, 30))
    const {data} = beginDrag(source)
    const hit = vi.spyOn($, "pointFromCoords").mockReturnValue({node: target.firstChild!, offset: 2})
    target.dispatchEvent(transferEvent("dragover", data, {clientX: 45, clientY: 15}))
    expect(hit).toHaveBeenCalledOnce()
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    expect($.selectedElement).toBe(source)
    const caret = editor.appendix.querySelector('[part~="drop-range-caret"]')
    expect(caret).not.toBeNull()
    const process = vi.spyOn(editor.features.selection, "processSelection")
    target.dispatchEvent(transferEvent("dragover", data, {clientX: 45, clientY: 15}))
    expect(hit).toHaveBeenCalledTimes(2)
    expect(process).not.toHaveBeenCalled()
    expect(editor.appendix.querySelector('[part~="drop-range-caret"]')).toBe(caret)
    hit.mockReturnValue({node: target.firstChild!, offset: 3})
    target.dispatchEvent(transferEvent("dragover", data, {clientX: 55, clientY: 15}))
    expect($.selectedElement).toBe(source)
    expect(process).not.toHaveBeenCalled()
    hit.mockReturnValue({node: target.firstChild!, offset: 2})
    target.dispatchEvent(transferEvent("drop", data, {clientX: 45, clientY: 15}))
    expect(source.isConnected).toBe(false)
    expect(Array.from(document.body.children)).toEqual([target])
    expect(target.textContent).toBe("tasourcerget")
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
  })

  it("keeps the native drag source connected and hit-testable until drop", () => {
    document.body.innerHTML = '<p>source</p><p>target</p>'
    const source = document.body.firstElementChild!
    const {data, surface} = beginDrag(source)
    expect(surface.isConnected).toBe(true)
    expect(getComputedStyle(surface).pointerEvents).not.toBe("none")
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: document.body, offset: 2})
    document.body.dispatchEvent(transferEvent("dragover", data))
    expect(editor.appendix.querySelector('[part~="node-drag-surface"]')).toBe(surface)
    expect(getComputedStyle(surface).pointerEvents).not.toBe("none")
    document.body.dispatchEvent(transferEvent("drop", data))
    expect(document.body.lastElementChild).toBe(source)
    expect(surface.isConnected).toBe(false)
  })

  it.each([false, true])("anchors idle drag surfaces and measures only transformed geometry (transform: %s)", transformed => {
    document.body.innerHTML = "<p>source</p>"
    const source = document.body.firstElementChild!
    if(transformed) (source as HTMLElement).style.transform = "rotate(10deg)"
    // Other editing overlays also redraw on resize; count only the drag
    // surface's frames in this geometry and lifecycle test.
    editor.features.collaboration.disable()
    editor.features.graphic.disable()
    editor.features.attribution.disable()
    editor.features.layout.disable()
    const callbacks = new Map<number, FrameRequestCallback>()
    let nextFrame = 0
    const requestFrame = vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation(callback => {
      const id = ++nextFrame
      callbacks.set(id, callback)
      return id
    })
    const cancelFrame = vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation(id => { callbacks.delete(id) })
    const measure = vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 100, 30))

    editor.features.manipulation.refreshNodeDragTarget(source)
    expect(requestFrame).toHaveBeenCalledTimes(transformed ? 1 : 0)
    callbacks.get(1)?.(0)
    expect(measure).toHaveBeenCalledTimes(transformed ? 1 : 0)

    window.dispatchEvent(new Event("resize"))
    expect(requestFrame).toHaveBeenCalledTimes(transformed ? 2 : 0)
    callbacks.get(2)?.(16)
    expect(measure).toHaveBeenCalledTimes(transformed ? 2 : 0)

    editor.features.manipulation.disable()
    expect(cancelFrame).not.toHaveBeenCalled()
    window.dispatchEvent(new Event("resize"))
    expect(requestFrame).toHaveBeenCalledTimes(transformed ? 2 : 0)
    editor.features.manipulation.enable()
    editor.features.collaboration.enable()
    editor.features.graphic.enable()
    editor.features.attribution.enable()
    editor.features.layout.enable()
  })

  it.each(["dragend", "dragleave", "disable"])("cleans up the drop indicator and handles %s", ending => {
    document.body.innerHTML = '<p>source</p><p>target</p>'
    const source = document.body.firstElementChild!
    const {data, surface} = beginDrag(source)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: document.body, offset: 2})
    document.body.dispatchEvent(transferEvent("dragover", data))
    if(ending === "disable") editor.features.manipulation.disable()
    else if(ending === "dragend") surface.dispatchEvent(transferEvent("dragend", data))
    else {
      document.body.dispatchEvent(transferEvent("dragleave", data, {relatedTarget: null, clientX: -1}))
      surface.dispatchEvent(transferEvent("dragend", data))
    }
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expectBodyToBe('<p>source</p><p>target</p>')
    if(ending !== "disable") expect($.selectedElement).toBe(source)
    editor.features.manipulation.enable()
  })

  it("hides the text drop caret when transfer handling is disabled", () => {
    document.body.innerHTML = '<p>target</p>'
    const data = new DataTransfer()
    data.setData("text/plain", "text")
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: document.querySelector("p")!.firstChild!, offset: 2})
    document.body.dispatchEvent(transferEvent("dragover", data))
    const caret = editor.appendix.querySelector('[part~="drop-range-caret"]')!
    expect(caret).not.toBeNull()
    editor.features.manipulation.disable()
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(caret.isConnected).toBe(false)
    editor.features.manipulation.enable()
  })
})



describe("independent positioned flows", () => {
  it.each(["position: absolute", "position: fixed", "float: left", "float: right"])("deletes across %s widgets without changing them", style => {
    document.body.innerHTML = `<p>before</p><flow-probe style="${style}"><p>private</p></flow-probe><p>after</p>`
    const widget = document.querySelector("flow-probe")!
    const html = widget.outerHTML
    $.selectRange(document.body.firstElementChild!.firstChild!, 0, document.body.lastElementChild!.firstChild!, 5)
    editor.features.manipulation.delete()
    expect(widget.parentElement).toBe(document.body)
    expect(widget.outerHTML).toBe(html)
    expect(document.body.textContent).toBe("private")
  })

  it.each(["backward", "forward"] as const)("joins the flow across positioned siblings on %s deletion", direction => {
    document.body.innerHTML = '<p>before</p><img style="position: fixed"><p>after</p>'
    const image = document.querySelector("img")!
    $.selectRange(document.body, 1)
    editor.features.manipulation.delete(direction)
    expect(image.parentElement).toBe(document.body)
    expect(document.querySelector("p")!.textContent).toBe("beforeafter")
    expect(document.querySelectorAll("p")).toHaveLength(1)
  })

  it.each(["position: absolute", "float: left", "float: right"])("keeps nested %s nodes in the original block on Enter", style => {
    document.body.innerHTML = `<p>before<span style="${style}">floating</span>after</p>`
    const block = document.querySelector("p")!
    const floating = document.querySelector("span")!
    $.move(block.firstChild!, 3)
    editor.features.manipulation.insert()
    expect(floating.parentElement).toBe(block)
    expect(document.querySelectorAll("p")).toHaveLength(2)
    expect(document.body.lastElementChild!.textContent).toBe("oreafter")
  })

  it("formats only text blocks belonging to the selected flow", () => {
    document.body.innerHTML = '<p>before</p><blockquote style="position: fixed"><p>floating</p></blockquote><p>after</p>'
    const floating = document.querySelector("blockquote")!
    $.selectRange(document.body.firstElementChild!.firstChild!, 0, document.body.lastElementChild!.firstChild!, 5)
    editor.features.manipulation.setBlockType("h2")
    expect(document.querySelectorAll("h2")).toHaveLength(2)
    expect(floating.firstElementChild!.localName).toBe("p")
    expect(floating.textContent).toBe("floating")
  })

  it("replaces a native text range while preserving its positioned subtree", () => {
    document.body.innerHTML = '<p>before<span style="position: absolute">floating</span>after</p>'
    const block = document.querySelector("p")!
    const floating = document.querySelector("span")!
    $.selectRange(block.firstChild!, 2, block.lastChild!, 3)
    const event = new InputEvent("beforeinput", {inputType: "insertText", data: "X", bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(floating.parentElement).toBe(block)
    expect(block.textContent).toBe("beXfloatinger")
  })
})

describe("element insertion conversions", () => {
  const convert = (tag: string) => editor.features.manipulation.actions.insertElement({type: "insertElement", tag})

  it.each([["h2", "p"], ["p", "h3"]])("converts a %s caret container to %s", (source, target) => {
    document.body.innerHTML = `<${source} id="intro" class="authored">one <b>two</b><!--keep--></${source}><p>other</p>`
    const bold = document.querySelector("b")!
    $.move(bold.firstChild!, 1)
    convert(target)
    expect(document.body.firstElementChild?.localName).toBe(target)
    expect(document.body.firstElementChild?.id).toBe("intro")
    expect(document.querySelector("b")).toBe(bold)
    expect(editor.toHTML(true)).toContain("<!--keep-->")
  })

  it.each(["ul", "ol", "table"])("converts multiple text elements to %s", tag => {
    document.body.innerHTML = `<p id="one">first</p><!--keep--><h2>second</h2><p>other</p>`
    const first = document.body.firstElementChild!, second = document.querySelector("h2")!
    $.selectRange(document.body, 0, document.body, 3)
    convert(tag)
    const wrapper = document.body.firstElementChild!
    expect(wrapper.localName).toBe(tag)
    expect(wrapper.querySelectorAll(tag === "table" ? "td" : "li")).toHaveLength(2)
    if(tag === "table") {
      expect(wrapper.querySelector("p")).toBe(first)
      expect(wrapper.querySelector("h2")).toBe(second)
    }
    else {
      expect(wrapper.querySelector("li")?.id).toBe("one")
      expect(wrapper.querySelector("li")?.textContent).toBe("first")
      expect(wrapper.querySelector("h2")).toBeNull()
      expect(wrapper.querySelector("li > p")?.textContent).toBe("second")
    }
    expect(wrapper.querySelectorAll("#one")).toHaveLength(1)
    expect(editor.toHTML(true)).toContain("<!--keep-->")
    expect(document.body.lastElementChild?.textContent).toBe("other")
  })

  it.each(["h2", "table", "details"])("wraps a partial formatted range in %s and splits the paragraph", tag => {
    document.body.innerHTML = "<p>before <b>selected</b> after</p>"
    const text = document.querySelector("b")!.firstChild!
    $.selectRange(text, 0, text, 8)
    convert(tag)
    expect(Array.from(document.body.children).map(element => element.localName)).toEqual(["p", tag, "p"])
    expect(document.body.children[0].textContent).toBe("before ")
    expect(document.body.children[1].textContent).toBe("selected")
    expect(document.body.children[2].textContent).toBe(" after")
    expect(document.body.children[1].querySelector("b")?.textContent).toBe("selected")
  })

  it.each(["ul", "ol"])("converts the whole paragraph containing a partial selection to %s", tag => {
    document.body.innerHTML = '<p id="intro">before <b>selected</b> after</p><p>other</p>'
    const text = document.querySelector("b")!.firstChild!
    $.selectRange(text, 1, text, 5)
    convert(tag)
    expect(editor.toHTML(true)).toBe(`<${tag}><li id="intro">before <b>selected</b> after</li></${tag}><p>other</p>`)
  })

  it.each(["ul", "ol"])("converts selected paragraph text to %s without leaving boundary paragraphs", async tag => {
    document.body.innerHTML = '<p id="first">First <b>bold</b><!--inside--><my-widget></my-widget></p><!--between--><p lang="de">Second</p><p>After</p>'
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const first = document.querySelector("p")!, second = document.querySelectorAll("p")[1]
    const bold = first.querySelector("b")!, widget = first.querySelector("my-widget")!
    $.selectRange(first.firstChild!, 2, second.firstChild!, 3)
    convert(tag)
    const converted = `<${tag}><li id="first">First <b>bold</b><!--inside--><my-widget></my-widget></li><!--between--><li lang="de">Second</li></${tag}><p>After</p>`
    expect(editor.toHTML(true)).toBe(converted)
    expect(document.querySelector("b")).toBe(bold)
    expect(document.querySelector("my-widget")).toBe(widget)
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo(); await Promise.resolve()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo(); await Promise.resolve()
    expect(editor.toHTML(true)).toBe(converted)
  })

  it("does not convert paragraphs touched only at their selection boundaries", () => {
    document.body.innerHTML = '<p>Before</p><p>Middle</p><p>After</p>'
    const paragraphs = document.querySelectorAll("p")
    $.selectRange(paragraphs[0].firstChild!, 6, paragraphs[2].firstChild!, 0)
    convert("ul")
    expect(editor.toHTML(true)).toBe('<p>Before</p><ul><li>Middle</li></ul><p>After</p>')
  })

  it.each([false, true])("converts fully selected paragraph text with backward selection %s", backward => {
    document.body.innerHTML = '<p>First</p><p>Second</p>'
    const [first, second] = Array.from(document.querySelectorAll("p"), paragraph => paragraph.firstChild!)
    const selection = document.getSelection()!
    selection.setBaseAndExtent(backward ? second : first, backward ? 6 : 0, backward ? first : second, backward ? 0 : 6)
    convert("ul")
    expect(editor.toHTML(true)).toBe('<ul><li>First</li><li>Second</li></ul>')
  })

  it.each(["start", "end"])("converts paragraphs when the %s endpoint is a parent boundary", endpoint => {
    document.body.innerHTML = '<p>First</p><p>Second</p><p>After</p>'
    const [first, second] = Array.from(document.querySelectorAll("p"), paragraph => paragraph.firstChild!)
    if(endpoint === "start") $.selectRange(document.body, 0, second, 3)
    else $.selectRange(first, 2, document.body, 2)
    convert("ul")
    expect(editor.toHTML(true)).toBe('<ul><li>First</li><li>Second</li></ul><p>After</p>')
  })

  it.each(["ul", "table"])("converts %s back to paragraphs", source => {
    document.body.innerHTML = source === "ul"
      ? "<ul><li><p>first</p></li><li>second</li></ul><p>other</p>"
      : "<table><tbody><tr><td><p>first</p></td><td>second</td></tr></tbody></table><p>other</p>"
    $.selectElement(document.body.firstElementChild!)
    convert("p")
    expect(Array.from(document.body.children).map(element => element.localName)).toEqual(["p", "p", "p"])
    expect(document.body.textContent).toBe("firstsecondother")
  })

  it.each(["ul", "ol", "menu", "dl"])("unwraps a selected %s into paragraphs, retaining item content", type => {
    const firstTag = type === "dl" ? "dt" : "li", secondTag = type === "dl" ? "dd" : "li"
    document.body.innerHTML = `<${type}><!--lead--><${firstTag} id="first" class="authored">One <b>bold</b><!--inside--></${firstTag}><${secondTag} lang="de">Two</${secondTag}><!--tail--></${type}><p>After</p>`
    const bold = document.querySelector("b")!
    $.selectElement(document.body.firstElementChild!)
    convert("p")
    expect(editor.toHTML(true)).toBe('<!--lead--><p id="first" class="authored">One <b>bold</b><!--inside--></p><p lang="de">Two</p><!--tail--><p>After</p>')
    expect(document.querySelector("b")).toBe(bold)
  })

  it("unwraps selected ordered items while preserving surrounding numbering, widgets, and undo", async () => {
    document.body.innerHTML = '<ol start="4" id="list"><li>First</li><li id="middle">Middle <b>bold</b><my-widget></my-widget></li><li>Last</li></ol>'
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const middle = document.querySelector("#middle")!, bold = middle.querySelector("b")!, widget = middle.querySelector("my-widget")!
    $.selectElement(middle)
    convert("p")
    expect(editor.toHTML(true)).toBe('<ol start="4" id="list"><li>First</li></ol><p id="middle">Middle <b>bold</b><my-widget></my-widget></p><ol start="6"><li>Last</li></ol>')
    expect(document.querySelector("b")).toBe(bold)
    expect(document.querySelector("my-widget")).toBe(widget)
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    editor.doc.undo(); await Promise.resolve()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo(); await Promise.resolve()
    expect(document.querySelector("p#middle")?.textContent).toBe("Middle bold")
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("unwraps the items touched by a partial text selection", () => {
    document.body.innerHTML = '<ul><li>First</li><li>Second</li><li>Third</li><li>Fourth</li></ul>'
    const items = document.querySelectorAll("li")
    const second = items[1].firstChild!, third = items[2].firstChild!
    $.selectRange(second, 2, third, 2)
    convert("p")
    expect(editor.toHTML(true)).toBe('<ul><li>First</li></ul><p>Second</p><p>Third</p><ul><li>Fourth</li></ul>')
    expect($.anchor).toBe(second)
    expect($.focus).toBe(third)
  })

  it.each(["container", "text", "backward", "container-to-text", "text-to-container"] as const)("converts all list items selected by %s to paragraphs", async mode => {
    document.body.innerHTML = '<ul><!--lead--><li id="first">First <b>bold</b></li><li lang="de">Second <my-widget></my-widget></li><li>Third</li><!--tail--></ul><p>After</p>'
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const list = document.querySelector("ul")!, items = list.querySelectorAll("li")
    const first = items[0].firstChild!, last = items[2].firstChild!
    const bold = list.querySelector("b")!, widget = list.querySelector("my-widget")!
    if(mode === "container") $.selectRange(list, 1, list, 4)
    else if(mode === "text") $.selectRange(first, 0, last, last.textContent!.length)
    else if(mode === "backward") $.selectRange(last, last.textContent!.length, first, 0)
    else if(mode === "container-to-text") $.selectRange(list, 1, last, last.textContent!.length)
    else $.selectRange(first, 0, list, 4)
    convert("p")
    const result = '<ul><!--lead--></ul><p id="first">First <b>bold</b></p><p lang="de">Second <my-widget></my-widget></p><p>Third</p><ul><!--tail--></ul><p>After</p>'
    expect(editor.toHTML(true)).toBe(result)
    expect(document.querySelector("b")).toBe(bold)
    expect(document.querySelector("my-widget")).toBe(widget)
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo(); await Promise.resolve()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo(); await Promise.resolve()
    expect(editor.toHTML(true)).toBe(result)
  })

  it("converts a newly created list back to the original paragraphs", () => {
    document.body.innerHTML = '<p>First</p><p>Second</p><p>Third</p>'
    $.selectRange(document.body, 0, document.body, 3)
    editor.features.list.toggleList("ul")
    convert("p")
    expect(editor.toHTML(true)).toBe('<p>First</p><p>Second</p><p>Third</p>')
  })

  it("converts only the selected list-container item range", () => {
    document.body.innerHTML = '<ol start="4"><li>First</li><li>Second</li><li>Third</li></ol>'
    const list = document.querySelector("ol")!
    $.selectRange(list, 1, list, 3)
    convert("p")
    expect(editor.toHTML(true)).toBe('<ol start="4"><li>First</li></ol><p>Second</p><p>Third</p>')
  })

  it.each(["after-list", "backward", "before-list", "empty-paragraph"] as const)("converts three items when selection extends to %s", async mode => {
    document.body.innerHTML = '<p>Before</p><ul><li>First</li><li>Second <b>bold</b></li><li>Third</li></ul><!--keep--><p></p><p>After</p>'
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const list = document.querySelector("ul")!, items = list.querySelectorAll("li")
    const first = items[0].firstChild!, last = items[2].firstChild!, bold = list.querySelector("b")!
    if(mode === "after-list") $.selectRange(first, 0, document.body, 2)
    else if(mode === "backward") $.selectRange(document.body, 2, first, 0)
    else if(mode === "before-list") $.selectRange(document.body, 1, last, last.textContent!.length)
    else $.selectRange(first, 0, document.querySelectorAll("p")[1], 0)
    convert("p")
    const result = '<p>Before</p><p>First</p><p>Second <b>bold</b></p><p>Third</p><!--keep--><p></p><p>After</p>'
    expect(editor.toHTML(true)).toBe(result)
    expect(document.querySelector("ul")).toBeNull()
    expect(document.querySelector("b")).toBe(bold)
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    editor.doc.undo(); await Promise.resolve()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo(); await Promise.resolve()
    expect(editor.toHTML(true)).toBe(result)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("preserves separators before a list when the selection starts at a parent boundary", () => {
    document.body.innerHTML = '<p>Before</p><!--keep-->\n<ul><li>First</li><li>Second</li><li>Third</li></ul><p>After</p>'
    const last = document.querySelectorAll("li")[2].firstChild!
    $.selectRange(document.body, 1, last, last.textContent!.length)
    convert("p")
    expect(editor.toHTML(true)).toBe('<p>Before</p><!--keep-->\n<p>First</p><p>Second</p><p>Third</p><p>After</p>')
  })

  it("leaves list content untouched when the range covers no items", () => {
    document.body.innerHTML = '<ul><!--keep--><li>First</li></ul>'
    const list = document.querySelector("ul")!
    $.selectRange(list, 0, list, 1)
    convert("p")
    expect(editor.toHTML(true)).toBe('<ul><!--keep--><li>First</li></ul>')
  })

  it("keeps the remaining ordered list's identity and numbering when its first item is unwrapped", () => {
    document.body.innerHTML = '<ol id="ordered" start="7"><li>First</li><li>Second</li></ol>'
    $.move(document.querySelector("li")!.firstChild!, 2)
    convert("p")
    expect(document.body.firstElementChild?.localName).toBe("p")
    expect(document.body.firstElementChild?.textContent).toBe("First")
    expect(document.querySelector("ol")?.id).toBe("ordered")
    expect(document.querySelector("ol")?.getAttribute("start")).toBe("8")
    expect(document.querySelector("ol")?.textContent).toBe("Second")
  })

  it("converts an empty selected list to an empty paragraph", () => {
    document.body.innerHTML = '<ul id="empty"></ul>'
    $.selectElement(document.querySelector("ul")!)
    convert("p")
    expect(editor.toHTML(true)).toBe('<p id="empty"></p>')
  })

  it("preserves nested lists and list attributes when unwrapping a selected list", () => {
    document.body.innerHTML = '<ul id="outer" lang="de"><li>Parent<ul><li>Nested</li></ul>After</li></ul>'
    const nested = document.querySelector("ul ul")!
    $.selectElement(document.body.firstElementChild!)
    convert("p")
    expect(editor.toHTML(true)).toBe('<p id="outer" lang="de">Parent</p><ul><li>Nested</li></ul><p>After</p>')
    expect(document.querySelector("ul")).toBe(nested)
  })

  it("unwraps a selected disclosure into its summary and body without rebuilding content", async () => {
    document.body.innerHTML = '<details id="disclosure" open><summary title="title">Intro <b>bold</b><!--inside--></summary><!--between--><p class="body">Body <my-widget></my-widget></p><ul><li>List</li></ul></details><p>After</p>'
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const details = document.querySelector("details")!, bold = details.querySelector("b")!
    const body = details.querySelector("p")!, widget = details.querySelector("my-widget")!, list = details.querySelector("ul")!
    $.selectElement(details)
    convert("p")
    expect(editor.toHTML(true)).toBe('<p title="title" id="disclosure">Intro <b>bold</b><!--inside--></p><!--between--><p class="body">Body <my-widget></my-widget></p><ul><li>List</li></ul><p>After</p>')
    expect(document.querySelector("b")).toBe(bold)
    expect(document.querySelector("p.body")).toBe(body)
    expect(document.querySelector("my-widget")).toBe(widget)
    expect(document.querySelector("ul")).toBe(list)
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    editor.doc.undo(); await Promise.resolve()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo(); await Promise.resolve()
    expect(document.querySelector("details")).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["summary", "p"])("unwraps a disclosure when its %s is selected", part => {
    document.body.innerHTML = '<details open><summary>Heading</summary><p>Body</p></details>'
    const text = document.querySelector(part)!.firstChild!
    $.selectRange(text, 1, text, 3)
    convert("p")
    expect(document.querySelector("details")).toBeNull()
    expect(Array.from(document.querySelectorAll("p"), paragraph => paragraph.textContent)).toEqual(["Heading", "Body"])
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(1)
    expect($.focusOffset).toBe(3)
  })

  it("preserves block content in a disclosure summary and its body", () => {
    document.body.innerHTML = '<details><summary><h2 id="heading">Heading</h2> tail</summary><!--keep--><blockquote><p>Body</p></blockquote></details>'
    const heading = document.querySelector("h2")!, section = document.querySelector("blockquote")!
    $.selectElement(document.querySelector("details")!)
    convert("p")
    expect(editor.toHTML(true)).toBe('<h2 id="heading">Heading</h2><p> tail</p><!--keep--><blockquote><p>Body</p></blockquote>')
    expect(document.querySelector("h2")).toBe(heading)
    expect(document.querySelector("blockquote")).toBe(section)
  })

  it("unwraps a list inside a disclosure without unwrapping the disclosure", () => {
    document.body.innerHTML = '<details open><summary>Heading</summary><ul><li>Item</li></ul></details>'
    const list = document.querySelector("ul")!
    $.selectElement(list)
    convert("p")
    expect(document.querySelector("details > p")?.textContent).toBe("Item")
    expect(document.querySelector("details > summary")?.textContent).toBe("Heading")
  })

  it("does not copy a temporary disclosure open state into the unwrapped document", () => {
    document.body.innerHTML = '<details open class="◆ ◆details-temporary-open"><summary>Heading</summary></details>'
    $.selectElement(document.querySelector("details")!)
    convert("p")
    expect(editor.toHTML(true)).toBe('<p>Heading</p>')
  })

  it("unwraps an empty disclosure into an empty paragraph", () => {
    document.body.innerHTML = '<details id="empty"></details>'
    $.selectElement(document.querySelector("details")!)
    convert("p")
    expect(editor.toHTML(true)).toBe('<p id="empty"></p>')
  })

  it("wraps a whole unfamiliar element in details without rebuilding it", () => {
    document.body.innerHTML = `<unknown-widget title="keep"><p>inside</p></unknown-widget><p>other</p>`
    const widget = document.body.firstElementChild!
    $.selectElement(widget)
    convert("details")
    expect(document.querySelector("details > unknown-widget")).toBe(widget)
    expect(document.querySelector("details > summary")).not.toBeNull()
  })

  it("converts a text container to a table with undo and redo", () => {
    document.body.innerHTML = "<p>one <b>two</b></p><p>other</p>"
    $.move(document.querySelector("b")!.firstChild!, 1)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    convert("table")
    editor.doc.syncFromDOM()
    const converted = editor.toHTML(true)
    expect(converted).toContain("<td>")
    expect(converted).not.toContain("◆")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(converted)
  })
})

describe("conversion boundaries", () => {
  it("converts both partially selected text blocks to list items", () => {
    document.body.innerHTML = "<p>before first</p><!--keep--><h2>second after</h2><p>other</p>"
    editor.doc.syncFromDOM()
    const first = document.querySelector("p")!.firstChild!, second = document.querySelector("h2")!.firstChild!
    $.selectRange(first, 7, second, 6)
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "ul"})
    expect(editor.toHTML(true)).toBe('<ul><li>before first</li><!--keep--><li><p id="second-after">second after</p></li></ul><p>other</p>')
  })

  it("leaves an invalid heading conversion untouched", () => {
    document.body.innerHTML = "<details open><summary>keep</summary></details>"
    const details = document.querySelector("details")!, summary = details.querySelector("summary")!
    $.move(summary.firstChild!, 2)
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "h2"})
    expect(document.querySelector("details")).toBe(details)
    expect(document.querySelector("summary")).toBe(summary)
    expect(summary.textContent).toBe("keep")
  })

  it("converts tables to lists while retaining comments and cell content", () => {
    document.body.innerHTML = `<table>\n<tbody><tr><td id="cell"><p>one</p></td><!--keep--><td>two</td></tr></tbody></table><p>other</p>`
    const paragraph = document.querySelector("td > p")!
    $.selectElement(document.querySelector("table")!)
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "ol"})
    expect(document.querySelectorAll("ol > li")).toHaveLength(2)
    expect(document.querySelector("ol p")).toBe(paragraph)
    expect(document.querySelector("ol > li")?.id).toBe("cell")
    expect(editor.toHTML(true)).toContain("<!--keep-->")
  })

  it("wraps a range in a quote when its content model permits it", () => {
    document.body.innerHTML = "<p>before selected after</p>"
    const text = document.querySelector("p")!.firstChild!
    $.selectRange(text, 7, text, 15)
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "blockquote"})
    expect(editor.toHTML(true)).toBe("<p>before </p><blockquote>selected</blockquote><p> after</p>")
  })
})

it("disallows heading insertion inside a list without changing other items", () => {
  document.body.innerHTML = "<ul><li><p>one</p></li><li><p>two</p></li></ul>"
  const list = document.querySelector("ul")!, other = document.querySelectorAll("li")[1]
  $.move(document.querySelector("p")!.firstChild!, 1)
  editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "h2"})
  expect(document.querySelector("ul")).toBe(list)
  expect(document.querySelector("li > h2")).toBeNull()
  expect(document.querySelector("li > p")?.textContent).toBe("one")
  expect(document.querySelectorAll("li")[1]).toBe(other)
})

it("wraps a capture-selected widget in details", () => {
  editor.schema.extendWidgets([{tagName: "capture-widget", editingConfig: {}}])
  document.body.innerHTML = "<capture-widget title=\"keep\"></capture-widget><p>other</p>"
  const widget = document.body.firstElementChild!
  editor.features.selection.captureElement(widget)
  editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "details"})
  expect(document.querySelector("details > capture-widget")).toBe(widget)
  expect(widget.getAttribute("title")).toBe("keep")
  expect(editor.features.selection.captureSelectedElement).toBeNull()
  expect(hasPresentationState(widget, "element-selected")).toBe(false)
})

it.each(["h1", "h2", "h3", "h4", "h5", "h6"])("disallows %s within a section nested in a list item", tag => {
  document.body.innerHTML = "<ul><li><section><p>keep</p></section></li></ul>"
  const paragraph = document.querySelector("p")!
  $.move(paragraph.firstChild!, 2)
  editor.features.manipulation.actions.insertElement({type: "insertElement", tag})
  expect(document.querySelector("p")).toBe(paragraph)
  expect(document.querySelector("li h1, li h2, li h3, li h4, li h5, li h6")).toBeNull()
})


describe("caption alignment", () => {
  it.each(["figure", "table"])("preserves %s caption content and alignment when only placement changes", kind => {
    document.body.innerHTML = kind === "figure"
      ? '<figure><!--keep--><custom-diagram data-value="7"></custom-diagram><figcaption style="text-align: right"><em>Keep</em></figcaption></figure>'
      : '<table><caption style="text-align: right"><em>Keep</em></caption><!--keep--><tbody><tr><td>Content</td></tr></tbody></table>'
    const target = document.body.firstElementChild!, caption = target.querySelector("figcaption, caption") as HTMLElement
    const content = caption.firstChild
    $.selectElement(target)
    for(const position of ["above", "below"] as const) {
      editor.features.manipulation.actions.setCaption({type: "setCaption", position})
      expect(editor.features.manipulation.getCaptionPosition()).toBe(position)
      expect(editor.features.manipulation.getCaptionAlignment()).toBe("right")
      expect(caption.firstChild).toBe(content)
      expect(target.innerHTML).toContain("<!--keep-->")
    }
    if(kind === "figure") expect(target.querySelector("custom-diagram")?.getAttribute("data-value")).toBe("7")
  })

  const states = (["figure", "table"] as const).flatMap(kind => (["above", "below"] as const)
    .flatMap(position => (["left", "center", "right"] as const).map(alignment => ({kind, position, alignment}))))
  it.each(states)("applies $position/$alignment to a $kind caption", ({kind, position, alignment}) => {
    document.body.innerHTML = kind === "figure" ? '<figure><p>Content</p><figcaption>Keep</figcaption></figure>'
      : '<table><caption>Keep</caption><tbody><tr><td>Content</td></tr></tbody></table>'
    const target = document.body.firstElementChild!, caption = target.querySelector("figcaption, caption") as HTMLElement
    $.selectElement(target)
    editor.features.manipulation.actions.setCaption({type: "setCaption", position, alignment})
    expect(caption.style.textAlign).toBe(alignment)
    expect(caption.textContent).toBe("Keep")
    expect(editor.features.manipulation.getCaptionPosition()).toBe(position)
    expect(editor.features.manipulation.getCaptionAlignment()).toBe(alignment)
    expect($.anchor).toBe(caption)
    expect(editor.toHTML(true)).toContain(`text-align: ${alignment}`)
  })

  it("undoes and redoes caption position and alignment together", () => {
    document.body.innerHTML = '<figure><p>Content</p><figcaption style="text-align: left">Keep</figcaption></figure>'
    $.selectElement(document.body.firstElementChild!)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    editor.features.manipulation.actions.setCaption({type: "setCaption", position: "above", alignment: "right"})
    const changed = editor.toHTML(true)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(changed)
  })
})
