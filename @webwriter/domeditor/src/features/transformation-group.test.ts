// @vitest-environment happy-dom
import {hasPresentationState, presentationStateElements} from "../presentation-state.js"
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest"
import "@testing-library/jest-dom/vitest"

import editorStyles from "../editor.css?raw"
import {DOMEditor} from "../domeditor"
import {$, cloneWithoutEditorMarkers} from "../utility"
import {markStateChangeEvent, selectionChangeEvent} from "../editor-bridge"
import {MATH_NAMESPACE} from "../math"
import * as Y from "yjs"
import {createTransformationHarness, mutationsDelivered} from "./transformation.test-utils"

const {
  setup, teardown, append, flushAnimationFrame, movePointer, queuePointer,
  targetElement, mockRect, selectNode, captureNode, pointer, getEditor, getFeature,
} = createTransformationHarness(vi)

let editor: DOMEditor
let feature: DOMEditor["features"]["transformation"]

beforeEach(() => {
  ({editor, feature} = setup())
})

afterEach(() => {
  vi.restoreAllMocks()
  teardown()
})

describe("freeform group transformation", () => {
  const layouts = ["canvas", "slides", "widget"] as const
  function group(mode: typeof layouts[number] = "canvas") {
    let parent = document.body
    if(mode === "widget") {
      editor.schema.extendWidgets([{tagName: "group-deck", editingConfig: {content: "group-page+"}},
        {tagName: "group-page", editingConfig: {content: "flow*"}}])
      const host = append(document.createElement("group-deck"))
      host.setAttribute("role", "document")
      parent = host.appendChild(document.createElement("group-page"))
      Object.assign(host, {layoutController: {get surface() { return host.firstElementChild }}})
    }
    else {
      document.body.className = `ww-${mode}`
      if(mode === "slides") {
        const viewport = append(document.createElement("div"))
        viewport.className = "ww-slides-viewport"
        parent = viewport.appendChild(Object.assign(document.createElement("section"), {className: "ww-slide"}))
      }
    }
    const first = parent.appendChild(document.createElement("group-widget"))
    first.innerHTML = '<span>Authored content</span><!--keep-->'
    first.attachShadow({mode: "open"}).innerHTML = '<button>Widget input</button>'
    const outside = parent.appendChild(document.createElement("p"))
    outside.textContent = "Unselected"
    const last = parent.appendChild(document.createElement("p"))
    last.textContent = "Last"
    for(const [target, x] of [[first, 0], [last, 200]] as const) {
      target.style.cssText = `position:absolute;left:${x}px;top:0px;width:100px;height:50px`
      vi.spyOn(target, "getBoundingClientRect").mockImplementation(() => {
        const matrix = new DOMMatrix(target.style.transform || undefined)
        const cssWidth = parseFloat(target.style.width), cssHeight = parseFloat(target.style.height)
        const width = Math.abs(matrix.a) * cssWidth + Math.abs(matrix.c) * cssHeight
        const height = Math.abs(matrix.b) * cssWidth + Math.abs(matrix.d) * cssHeight
        return new DOMRect(100 + parseFloat(target.style.left) + cssWidth / 2 - width / 2,
          100 + parseFloat(target.style.top) + cssHeight / 2 - height / 2, width, height)
      })
    }
    if(mode === "slides") {
      editor.features.slides.ensureContent()
      flushAnimationFrame()
      editor.features.slides.actions.navigateSlides({type: "navigateSlides", operation: "actual-size"})
    }
    $.selectElements([first, last])
    editor.features.selection.processSelection(undefined, {scrollIntoView: false})
    return {first, last, outside, parent}
  }

  function start(control: string, x = 400, y = 150) {
    feature.overlay.querySelector<HTMLElement>(`#◆transform-overlay-${control}`)!
      .dispatchEvent(pointer("pointerdown", {pointerId: 31, clientX: x, clientY: y}))
  }
  const move = (x: number, y: number, modifiers: PointerEventInit = {}) => movePointer(pointer("pointermove", {
    pointerId: 31, clientX: x, clientY: y, ...modifiers,
  }))
  const end = () => document.dispatchEvent(pointer("pointerup", {pointerId: 31}))

  it.each(layouts)("offers a %s group frame without resize handles and moves every selected item from its border", async mode => {
    const {first, last, outside, parent} = group(mode)
    const children = Array.from(parent.childNodes), content = first.innerHTML
    expect(feature.overlay).not.toHaveAttribute("visibility")
    expect(feature.overlay.style.left).toBe("100px")
    expect(feature.overlay.style.width).toBe("300px")
    expect(feature.overlay.style.height).toBe("50px")
    expect(feature.overlay.querySelectorAll(".◆transform-overlay-scale:not([hidden])")).toHaveLength(0)
    expect(feature.overlay.querySelector("#◆transform-overlay-rotator")).not.toHaveAttribute("hidden")
    expect(feature.controlContainer(first)).toBeNull()
    editor.doc.syncFromDOM()
    const initial = editor.toHTML(true)
    start("scale-right", 400, 125)
    move(440, 155)
    end()
    expect(first.style.left).toBe("40px")
    expect(last.style.left).toBe("240px")
    expect(first.style.top).toBe("40px")
    expect(last.style.top).toBe("40px")
    expect($.selectedElements).toEqual([first, last])
    expect(Array.from(parent.childNodes)).toEqual(children)
    expect(first.innerHTML).toBe(content)
    expect(outside.style.cssText).toBe("")
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    const moved = editor.toHTML(true)
    expect(moved).not.toMatch(/◆|transform-overlay/)
    expect(editor.doc.body.toString()).not.toMatch(/◆|transform-overlay/)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(initial)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(moved)
  })

  it("moves the group when dragging a selected item's authored content", () => {
    const {first, last} = group()
    first.firstElementChild!.dispatchEvent(pointer("pointerdown", {pointerId: 31, clientX: 150, clientY: 125}))
    move(180, 145, {shiftKey: true})
    end()
    expect(first.style.left).toBe("40px")
    expect(last.style.left).toBe("240px")
    expect(first.style.top).toBe("0px")
    expect($.selectedElements).toEqual([first, last])
  })

  it("ignores incidental widget shadow input", () => {
    const {first, last} = group()
    first.shadowRoot!.querySelector("button")!.dispatchEvent(pointer("pointerdown", {pointerId: 31, clientX: 150, clientY: 125}))
    move(190, 155)
    end()
    expect(first.style.left).toBe("0px")
    expect(last.style.left).toBe("200px")
  })

  describe.each(layouts)("%s group resizing", mode => {
    it.each(["up-left", "up-up", "up-right", "right-right", "down-right", "down-down", "down-left", "left-left"])("hides and ignores the %s resize handle", direction => {
      const {first, last} = group(mode)
      const initial = [first.style.cssText, last.style.cssText]
      const handle = feature.overlay.querySelector<HTMLElement>(`#◆transform-overlay-scale-${direction}`)!
      expect(handle).toHaveAttribute("hidden")
      expect(handle.getAttribute("part")).toContain("transform-overlay-scale-hidden")
      start(`scale-${direction}`)
      move(460, 170, {ctrlKey: true, metaKey: true, shiftKey: true})
      end()
      handle.addEventListener("mousedown", event => feature.handleScaleStart(event), {once: true})
      handle.dispatchEvent(new MouseEvent("mousedown", {button: 0, clientX: 400, clientY: 150}))
      feature.handleScaleDrag(new MouseEvent("mousemove", {clientX: 460, clientY: 170}))
      feature.handleScaleEnd()
      expect([first.style.cssText, last.style.cssText]).toEqual(initial)
      expect($.selectedElements).toEqual([first, last])
      expect(document.body.className).not.toContain("◆transform-scaling")
    })

    it("restores individual resize handles after selecting one item", () => {
      const {first} = group(mode)
      editor.features.selection.selectElement(first)
      expect(feature.overlay.querySelectorAll(".◆transform-overlay-scale:not([hidden])")).toHaveLength(8)
    })
  })

  it("rotates all members around the group center", () => {
    const {first, last} = group()
    start("rotator", 250, 75)
    move(300, 125)
    end()
    for(const target of [first, last]) expect(new DOMMatrix(target.style.transform).b).toBeCloseTo(1)
    expect(first.getBoundingClientRect().top).toBeCloseTo(-25)
    expect(last.getBoundingClientRect().top - first.getBoundingClientRect().top).toBeCloseTo(200)
    expect(first.getBoundingClientRect().left).toBeCloseTo(last.getBoundingClientRect().left)
    expect($.selectedElements).toEqual([first, last])
  })

  it("measures selected items after each edge pan, including when a pointer stops moving", () => {
    const {first, last} = group()
    expect(feature.setSpatialGrouping("group")).toBe(true)
    let shift = 0
    for(const element of [first, last]) {
      const read = vi.mocked(element.getBoundingClientRect).getMockImplementation()!
      vi.mocked(element.getBoundingClientRect).mockImplementation(() => {
        const rect = read()
        return new DOMRect(rect.x - shift, rect.y, rect.width, rect.height)
      })
    }
    const {canvas, selection} = editor.features
    vi.spyOn(canvas, "clientPoint").mockImplementation((x, y) => ({x: x + shift, y}))
    vi.spyOn(canvas, "panAtEdge").mockImplementation(() => { shift += 10; return true })
    const paint = vi.spyOn(selection, "positionGroupOutlines")
    start("scale-down-right")
    feature.handleScaleDrag(new MouseEvent("mousemove", {clientX: 460, clientY: 180}))
    for(const x of [null, 470, null]) {
      if(x) queuePointer(pointer("pointermove", {pointerId: 31, clientX: x, clientY: 180}))
      const previous = shift
      flushAnimationFrame()
      expect(shift).toBe(previous + 10)
      const boxes = paint.mock.lastCall![0]
      for(const element of [first, last]) {
        const visible = element.getBoundingClientRect(), outline = boxes.get(element)!.rect
        expect([outline.left, outline.width]).toEqual([visible.left, visible.width])
      }
    }
    const beforeRelease = shift
    end()
    flushAnimationFrame()
    expect(shift).toBe(beforeRelease)
  })

  it("keeps existing outlines during a shared resize and refreshes them when the selection changes", async () => {
    const {first, last, outside} = group()
    expect(feature.setSpatialGrouping("group")).toBe(true)
    await mutationsDelivered()
    const outlines = () => Array.from(editor.appendix.querySelectorAll('[part~="multi-selection-overlay"]'))
    const original = outlines()
    expect(original).toHaveLength(2)
    start("scale-down-right")
    move(460, 180)
    editor.doc.syncFromDOM()
    await mutationsDelivered()
    const current = outlines()
    expect(current).toHaveLength(original.length)
    current.forEach((outline, index) => expect(outline).toBe(original[index]))
    expect(first.style.width).not.toBe("100px")

    const post = vi.spyOn(editor, "postHostMessage")
    $.selectElements([first, outside])
    editor.features.selection.processSelection(undefined, {scrollIntoView: false})
    editor.postSelectionPath()
    expect(post).toHaveBeenCalledWith(expect.objectContaining({type: selectionChangeEvent}))
    move(470, 190)
    await mutationsDelivered()
    expect(first.style.width).toBe("100px")
    expect($.selectedElements).toEqual([first, outside])
    expect(hasPresentationState(last, "atomic-range-selected")).toBe(false)
    expect(hasPresentationState(outside, "atomic-range-selected")).toBe(true)
    expect(original.every(outline => !outline.isConnected)).toBe(true)
  })

  it.each(["resize", "rotate", "rotate and cancel"])("publishes mark and selection state once after group %s", async mode => {
    const {first} = group()
    expect(feature.setSpatialGrouping("group")).toBe(true)
    await mutationsDelivered()
    const initialStyle = first.style.cssText
    const outlines = () => Array.from(editor.appendix.querySelectorAll('[part~="multi-selection-overlay"]'))
    const original = outlines()
    const post = vi.spyOn(editor, "postHostMessage")
    const events = (type: string) => post.mock.calls.filter(([message]) => (message as {type: string}).type === type)
    if(mode === "resize") {
      start("scale-down-right")
      move(460, 180)
    }
    else {
      start("rotator", 250, 75)
      move(300, 125)
    }
    expect(first.style.cssText).not.toBe(initialStyle)
    editor.doc.syncFromDOM()
    await mutationsDelivered()
    expect(events(markStateChangeEvent)).toHaveLength(0)
    expect(events(selectionChangeEvent)).toHaveLength(0)

    if(mode !== "rotate and cancel") end()
    else {
      document.dispatchEvent(pointer("pointercancel", {pointerId: 31}))
      expect(first.style.cssText).toBe(initialStyle)
    }
    await mutationsDelivered()
    expect(events(markStateChangeEvent)).toHaveLength(1)
    expect(events(selectionChangeEvent)).toEqual([[expect.objectContaining({
      type: selectionChangeEvent, detail: expect.objectContaining({nodeSelected: true}),
    })]])
    expect(outlines()).toHaveLength(original.length)
    outlines().forEach((outline, index) => expect(outline).toBe(original[index]))
  })

  it.each(["resize", "rotate"] as const)("cancels group %s when another edit changes a gesture-owned style", async mode => {
    const {first, last} = group()
    expect(feature.setSpatialGrouping("group")).toBe(true)
    const initial = first.style.cssText
    const property = mode === "resize" ? "width" : "transform"
    const before = last.style.getPropertyValue(property)
    if(mode === "resize") {
      start("scale-down-right")
      move(460, 180)
    }
    else {
      start("rotator", 250, 75)
      move(300, 125)
    }
    expect(last.style.getPropertyValue(property)).not.toBe(before)
    const concurrent = mode === "resize" ? "210px" : "rotate(5deg)"
    last.style.setProperty(property, concurrent, "important")
    move(470, 190)
    end()
    await mutationsDelivered()

    expect(first.style.cssText).toBe(initial)
    expect(last.style.getPropertyValue(property)).toBe(concurrent)
    expect(last.style.getPropertyPriority(property)).toBe("important")
    expect(document.body.className).not.toMatch(/◆transform-(?:scaling|rotating)/)
    expect($.selectedElements).toEqual([first, last])
  })

  it.each(layouts)("persists non-adjacent %s groups and drills into an individual member", async mode => {
    const {first, last, outside, parent} = group(mode)
    const children = Array.from(parent.childNodes)
    const button = feature.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-group")!
    expect(button).toHaveAttribute("aria-label", "Group")
    editor.doc.syncFromDOM()
    button.click()
    const id = first.getAttribute("data-ww-group")
    expect(id).toBeTruthy()
    expect(last).toHaveAttribute("data-ww-group", id)
    expect(outside).not.toHaveAttribute("data-ww-group")
    expect(Array.from(parent.childNodes)).toEqual(children)
    expect(editor.doc.body.toString()).toContain(`data-ww-group="${id}"`)
    expect(editor.toHTML(true)).not.toContain("transform-overlay-group")
    expect(button).toHaveAttribute("aria-label", "Ungroup")

    editor.features.selection.selectElement(outside)
    const press = () => first.firstElementChild!.dispatchEvent(pointer("pointerdown", {pointerId: 31, clientX: 150, clientY: 125}))
    press(); end()
    expect($.selectedElements).toEqual([first, last])
    press(); end()
    expect($.selectedElement).toBe(first)
    expect(button.hidden).toBe(true)
    const outline = () => editor.appendix.querySelector<HTMLElement>('[part~="transform-overlay-group-context"]')
    expect(outline()?.style.width).toBe("300px")
    expect(outline()).toHaveAttribute("aria-label", "Select group")
    const edge = outline()!.querySelector<HTMLElement>('[part~="transform-overlay-edge-right"]')!
    const pointerDown = pointer("pointerdown", {cancelable: true})
    edge.dispatchEvent(pointerDown)
    expect(pointerDown.defaultPrevented).toBe(true)
    edge.click()
    expect($.selectedElements).toEqual([first, last])
    expect(outline()).toBeNull()
    press(); end()
    expect(editor.features.manipulation.actions.getStyleState({type: "getStyleState", topLevel: true}).target?.spatialGrouping)
      .toEqual({canGroup: false, canUngroup: true})
    expect(feature.actions.setSpatialGrouping({type: "setSpatialGrouping", mode: "ungroup"})).toBe(true)
    expect(last).not.toHaveAttribute("data-ww-group")
    expect(outline()).toBeNull()
    await mutationsDelivered()
    editor.doc.undo()
    expect(last).toHaveAttribute("data-ww-group", id)
    await mutationsDelivered()
    expect(outline()).not.toBeNull()
    editor.doc.redo()
    expect(last).not.toHaveAttribute("data-ww-group")
  })

  it.each(layouts)("preserves proportions when Shift-resizing a saved %s group", mode => {
    const {first, last} = group(mode)
    expect(feature.setSpatialGrouping("group")).toBe(true)
    start("scale-down-right")
    move(550, 160, {shiftKey: true})
    end()
    for(const target of [first, last]) {
      expect(target.style.width).toBe("150px")
      expect(target.style.height).toBe("75px")
      expect(target.style.getPropertyValue("scale")).toBe("")
      expect(target.style.transform).toBe("")
    }
  })

  it.each(layouts)("resizes, rotates and deletes a saved %s group as a unit", async mode => {
    const {first, last, outside} = group(mode)
    expect(feature.setSpatialGrouping("group")).toBe(true)
    expect(feature.overlay.querySelectorAll(".◆transform-overlay-scale:not([hidden])")).toHaveLength(8)
    start("scale-down-right")
    move(550, 175)
    end()
    for(const target of [first, last]) {
      expect(target.style.width).toBe("150px")
      expect(target.style.height).toBe("80px") // The 25px pointer delta snaps to 30px.
      expect(target.style.transform).toBe("")
    }
    expect(first.getBoundingClientRect().left).toBeCloseTo(100)
    expect(last.getBoundingClientRect().left).toBeCloseTo(400)
    expect(feature.overlay.style.width).toBe("450px")
    start("rotator", 325, 70)
    move(410, 140)
    end()
    expect(new DOMMatrix(first.style.transform).b).toBeCloseTo(1)
    expect(new DOMMatrix(last.style.transform).b).toBeCloseTo(1)
    expect(feature.overlay.style.transform).toBe("rotate(90deg)")
    expect(parseFloat(feature.overlay.style.width)).toBeCloseTo(450)
    expect(first.getAttribute("data-ww-group-rotation")).toBe("90")
    expect(editor.toHTML(true)).toContain('data-ww-group-rotation="90"')
    expect(editor.doc.body.toString()).toContain("transform: matrix(0, 1")
    const rotated = editor.doc.body.toString()
    editor.features.selection.selectElement(first)
    const outline = editor.appendix.querySelector<HTMLElement>('[part~="transform-overlay-group-context"]')!
    expect(outline.style.transform).toBe("rotate(90deg)")
    outline.click()
    expect(feature.overlay.style.transform).toBe("rotate(90deg)")

    const transforms = [first.style.transform, last.style.transform]
    expect([first.style.width, last.style.width]).toEqual(["150px", "150px"])
    expect(parseFloat(feature.overlay.style.width)).toBeCloseTo(450)
    start("scale-right-right", 325, 365)
    move(325, 455)
    end()
    for(const [index, target] of [first, last].entries()) {
      expect(parseFloat(target.style.width)).toBeCloseTo(180)
      expect(target.style.height).toBe("80px")
      expect(target.style.transform).toBe(transforms[index])
    }
    expect(feature.overlay.style.transform).toBe("rotate(90deg)")
    expect(parseFloat(feature.overlay.style.width)).toBeCloseTo(540)

    await mutationsDelivered()
    editor.doc.undo()
    expect(editor.doc.body.toString()).toBe(rotated)
    editor.doc.undo()
    expect(first.hasAttribute("data-ww-group-rotation")).toBe(false)
    editor.doc.redo()
    expect(editor.doc.body.toString()).toBe(rotated)
    expect(first.getAttribute("data-ww-group-rotation")).toBe("90")
    feature.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-delete")!.click()
    expect(first.isConnected).toBe(false)
    expect(last.isConnected).toBe(false)
    expect(outside.isConnected).toBe(true)
  })

  it("keeps membership scoped to one slide and refreshes it after a remote edit", async () => {
    const {first, last, parent} = group("slides")
    expect(feature.setSpatialGrouping("group")).toBe(true)
    const otherSlide = parent.cloneNode() as HTMLElement
    const elsewhere = first.cloneNode() as HTMLElement
    otherSlide.removeAttribute("id")
    parent.after(otherSlide)
    otherSlide.append(elsewhere)
    expect(feature.groupSelectionPeers(first)).toEqual([first, last])
    $.selectElements([first, elsewhere])
    expect(feature.setSpatialGrouping("group")).toBe(false)
    editor.features.selection.selectElement(first)
    last.id = "last-group-member"
    editor.doc.syncFromDOM()
    const [shared] = [...editor.doc.body.createTreeWalker(node => node instanceof Y.XmlElement && node.getAttribute("id") === last.id)]
    editor.doc.doc.transact(() => (shared as Y.XmlElement).removeAttribute("data-ww-group"), "remote-test")
    await mutationsDelivered()
    expect(feature.groupSelectionPeers(first)).toEqual([first])
    expect(editor.appendix.querySelector('[part~="transform-overlay-group-context"]')).toBeNull()
  })

  it.each(["Escape", "pointercancel", "removed", "replaced", "remote", "concurrent", "disable", "destroy"])("cancels every member and cleans markers on %s", async outcome => {
    const {first, last} = group()
    const initial = first.style.cssText
    start("scale-right", 400, 125)
    move(440, 155)
    first.title = "Concurrent unrelated edit"
    if(outcome === "Escape") document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, key: "Escape"}))
    else if(outcome === "pointercancel") document.dispatchEvent(pointer("pointercancel", {pointerId: 31}))
    else if(outcome === "disable") feature.disable()
    else if(outcome === "destroy") editor.destroy()
    else {
      if(outcome === "removed") last.remove()
      else if(outcome === "replaced") last.replaceWith(last.cloneNode(true))
      else if(outcome === "remote") {
        editor.doc.syncFromDOM()
        editor.doc.doc.transact(() => editor.doc.body.delete(editor.doc.body.length - 1, 1), "remote-test")
      }
      else last.style.left = "500px"
      move(460, 165)
    }
    await mutationsDelivered()
    expect(first.style.cssText).toBe(initial)
    expect(first.title).toBe("Concurrent unrelated edit")
    expect(last.style.left).toBe(outcome === "concurrent" ? "500px" : "200px")
    expect(hasPresentationState(document.body, "transform-moving")).toBe(false)
    editor.features.selection.selectElement(first)
    expect(hasPresentationState(last, "transform-target")).toBe(false)
    expect(presentationStateElements(document, "transform-target")).toHaveLength(outcome === "disable" || outcome === "destroy" ? 0 : 1)
  })

  it("deletes all selected members in one undo step", () => {
    const {first, last, outside} = group()
    editor.doc.syncFromDOM()
    const initial = editor.toHTML(true)
    feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-delete")!.click()
    expect(first.isConnected).toBe(false)
    expect(last.isConnected).toBe(false)
    expect(outside.isConnected).toBe(true)
    expect(feature.overlay).toHaveAttribute("visibility", "hidden")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(initial)
  })
})


describe("drop, cancellation, and document ownership", () => {
  function transfer(type: string, data: DataTransfer, extra: Record<string, unknown> = {}) {
    const event = new Event(type, {bubbles: true, cancelable: true, composed: true})
    Object.assign(event, {dataTransfer: data, clientX: 10, clientY: 10, ...extra})
    return event
  }

  it("starts a native drag of the presented selection from its frame without refreshing the selection again", () => {
    vi.spyOn(DataTransfer.prototype, "setDragImage").mockImplementation(() => {})
    document.body.innerHTML = '<p>before</p><demo-widget>source<!--keep--></demo-widget><p>after</p>'
    const source = document.querySelector("demo-widget")!, other = document.querySelector("p")!
    const authored = document.body.innerHTML
    mockRect(source as HTMLElement)
    selectNode(source)
    expect(feature.target).toBe(source)
    const edge = feature.overlay.querySelector<HTMLElement>(".◆transform-overlay-edge")!
    expect(edge.draggable).toBe(true)
    const process = vi.spyOn(editor.features.selection, "processSelection")
    const start = vi.spyOn(editor.features.manipulation, "startNodeDrag")

    edge.dispatchEvent(transfer("dragstart", new DataTransfer()))
    expect(start).toHaveBeenCalledTimes(1)
    expect(start.mock.calls[0][1]).toBe(source)
    expect(process).not.toHaveBeenCalled()
    expect(editor.features.manipulation.draggedElement).toBe(source)
    expect(editor.features.manipulation.hasNodeDrag).toBe(true)

    // A drag that ends without a drop is cleaned up by its end.
    edge.dispatchEvent(transfer("dragend", new DataTransfer()))
    expect(editor.features.manipulation.hasNodeDrag).toBe(false)
    expect(editor.features.manipulation.draggedElement).toBeNull()
    expect($.selectedElement).toBe(source)

    // The frame can outlive a selection that another source has moved on.
    // The drag then still starts from a selected and presented element.
    process.mockClear()
    $.selectElement(other)
    edge.dispatchEvent(transfer("dragstart", new DataTransfer()))
    expect(process).toHaveBeenCalled()
    expect($.selectedElement).toBe(source)
    expect(hasPresentationState(source, "element-selected")).toBe(true)
    expect(editor.features.manipulation.draggedElement).toBe(source)
    edge.dispatchEvent(transfer("dragend", new DataTransfer()))
    expect(document.body.innerHTML).toBe(authored)
    expect(editor.toHTML(true)).not.toMatch(/◆|transform-overlay|node-drag-surface/)
  })

  it("keeps the drag surface built for a dropped element when its drag ends", () => {
    vi.spyOn(DataTransfer.prototype, "setDragImage").mockImplementation(() => {})
    document.body.innerHTML = '<demo-widget>source</demo-widget><p>one</p><p>two</p>'
    const source = document.querySelector("demo-widget")!
    mockRect(source as HTMLElement)
    selectNode(source)
    const edge = feature.overlay.querySelector<HTMLElement>(".◆transform-overlay-edge")!
    const data = new DataTransfer()
    edge.dispatchEvent(transfer("dragstart", data))
    expect(editor.features.manipulation.hasNodeDrag).toBe(true)

    vi.spyOn($, "pointFromCoords").mockReturnValue({node: document.body, offset: 3})
    document.body.dispatchEvent(transfer("drop", data))
    expect(document.body.lastElementChild).toBe(source)
    expect(editor.features.manipulation.hasNodeDrag).toBe(false)
    expect($.selectedElement).toBe(source)
    const surface = editor.appendix.querySelector('[part~="node-drag-surface"]')
    expect(surface).not.toBeNull()
    const refresh = vi.spyOn(editor.features.manipulation, "refreshNodeDragTarget")

    edge.dispatchEvent(transfer("dragend", data))
    expect(refresh).not.toHaveBeenCalled()
    expect(editor.appendix.querySelector('[part~="node-drag-surface"]')).toBe(surface)
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.toHTML(true)).not.toMatch(/◆|node-drag-surface/)
  })

  it.each(["img", "demo-widget"])("changes native float without moving %s or changing its contents", tag => {
    const paragraph = targetElement()
    const target = paragraph.appendChild(document.createElement(tag))
    target.style.maxWidth = "30rem"
    const text = paragraph.firstChild
    if(tag === "demo-widget") captureNode(target)
    else selectNode(target)
    expect(Array.from(feature.overlay.querySelectorAll<HTMLButtonElement>('[id^="◆transform-overlay-float-"]'))
      .map(button => button.id)).toEqual([
        "◆transform-overlay-float-none",
        "◆transform-overlay-float-far-left",
        "◆transform-overlay-float-far-right",
      ])
    const click = (side: string) => feature.overlay.querySelector<HTMLButtonElement>(`#◆transform-overlay-float-${side}`)!.click()
    click("far-left")
    expect(target).toHaveClass("ww-float-left")
    expect(target.style.getPropertyValue("margin-left")).toBe("")
    expect(feature.arranger.getAttribute("data-float")).toBe("far-left")
    expect(feature.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-float-far-left")?.getAttribute("aria-label")).toBe("Float left")
    click("far-right")
    expect(target).toHaveClass("ww-float-right")
    expect(target.style.getPropertyValue("margin-right")).toBe("")
    expect(feature.arranger.getAttribute("data-float")).toBe("far-right")
    click("none")
    expect(target).not.toHaveClass("ww-float-left", "ww-float-right")
    expect(target.style.float).toBe("")
    expect(target.style.maxWidth).toBe("30rem")
    expect(target.parentElement).toBe(paragraph)
    expect(paragraph.firstChild).toBe(text)
    expect(document.querySelector(".ww-column-group")).toBeNull()
    if(tag === "demo-widget") expect(editor.features.selection.captureSelectedElement).toBe(target)
    else expect($.selectedElement).toBe(target)
  })

  it("restores transform properties while retaining unrelated styling", () => {
    const target = targetElement()
    Object.assign(target.style, {
      width: "80px", height: "40px", position: "absolute", top: "12px", left: "14px",
      maxWidth: "70px", maxHeight: "30px",
      float: "left", color: "rebeccapurple",
    })
    target.classList.add("ww-column-left", "authored")
    target.style.setProperty("rotate", "15deg")
    target.style.setProperty("z-index", "7")
    target.style.setProperty("--unfamiliar", "keep")
    selectNode(target)
    feature.restore()
    expect(target).toHaveClass("authored")
    expect(target.classList.contains("ww-column-left")).toBe(true)

    for(const property of ["width", "height", "max-width", "max-height", "rotate", "float", "position", "top", "left", "z-index"]) {
      expect(target.style.getPropertyValue(property)).toBe("")
    }
    expect(target.style.color).toBe("rebeccapurple")
    expect(target.style.getPropertyValue("--unfamiliar")).toBe("keep")
  })

  it("ignores positioning controls in document layout", () => {
    const target = targetElement()
    target.style.cssText = "width:80px;height:40px"
    selectNode(target)
    const initial = target.style.cssText
    feature.toggleAbsoluteRelative()
    feature.toggleSticky()
    feature.anchor.dispatchEvent(new MouseEvent("click", {bubbles: true, ctrlKey: true}))
    feature.anchor.dispatchEvent(new MouseEvent("click", {bubbles: true, shiftKey: true}))
    expect(target.style.cssText).toBe(initial)
  })

  it("cycles canvas anchor positioning with Ctrl/Cmd and switches to fixed with Shift", () => {
    document.body.classList.add("ww-canvas")
    const target = targetElement()
    Object.assign(target.style, {position: "absolute", width: "80px", height: "40px", left: "0px", top: "0px"})
    selectNode(target)
    mockRect(target)
    const anchor = feature.anchor
    const modifierClick = (options: MouseEventInit = {}) => anchor.dispatchEvent(new MouseEvent("click", {bubbles: true, ctrlKey: true, ...options}))

    modifierClick()
    expect(target.style.position).toBe("relative")
    modifierClick()
    expect(target.style.position).toBe("sticky")
    modifierClick()
    expect(target.style.position).toBe("absolute")
    modifierClick({ctrlKey: false, shiftKey: true})
    expect(target.style.position).toBe("fixed")
  })

  it("uses front/back z-order controls without touching nested peers", () => {
    const target = targetElement()
    const sibling = targetElement()
    const nested = target.appendChild(document.createElement("span")) as HTMLElement
    Object.assign(target.style, {position: "absolute", zIndex: "1"})
    Object.assign(sibling.style, {position: "absolute", zIndex: "2"})
    Object.assign(nested.style, {position: "absolute", zIndex: "77"})
    selectNode(target)

    feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-z-front")!.dispatchEvent(new MouseEvent("click", {bubbles: true}))
    expect(parseInt(target.style.zIndex)).toBeGreaterThan(parseInt(sibling.style.zIndex))
    expect(nested.style.zIndex).toBe("77")
    feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-z-back")!.dispatchEvent(new MouseEvent("click", {bubbles: true}))
    expect(parseInt(target.style.zIndex)).toBeLessThan(parseInt(sibling.style.zIndex))
    expect(nested.style.zIndex).toBe("77")
  })

  it("excludes editor markers from serialized and shared HTML", () => {
    const target = targetElement()
    selectNode(target)
    expect(hasPresentationState(target, "transform-target")).toBe(true)
    editor.doc.syncFromDOM()

    expect(editor.toHTML(true)).not.toContain("◆transform-target")
    expect(editor.toHTML(true)).not.toContain("◆element-selected")
    expect(editor.doc.body.toString()).not.toContain("◆transform-target")
    expect(editor.doc.body.toString()).not.toContain("◆element-selected")
  })

  it("disables the feature by removing overlay and active gesture markers", () => {
    vi.spyOn(editor.features.canvas, "active", "get").mockReturnValue(true)
    const target = targetElement()
    Object.assign(target.style, {position: "absolute", width: "100px", height: "50px", left: "0px", top: "0px"})
    selectNode(target)
    mockRect(target)
    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0, clientX: 100, clientY: 100}))
    feature.handleMoveDrag(new MouseEvent("mousemove", {button: 0, clientX: 130, clientY: 100}))
    expect(hasPresentationState(document.body, "transform-moving")).toBe(true)

    feature.disable()

    expect(editor.appendix.querySelector("#◆transform-overlay")).toBeNull()
    expect(hasPresentationState(document.body, "transform-moving") || hasPresentationState(document.body, "transform-rotating") || hasPresentationState(document.body, "transform-scaling-ew") || hasPresentationState(document.body, "transform-scaling-ns")).toBe(false)
    expect(hasPresentationState(target, "transform-target")).toBe(false)
  })

  it.each([125, 175])("does not apply a float when dragging over itself or its descendants at x=%i", x => {
    const target = targetElement()
    Object.assign(target.style, {width: "100px", color: "red", float: "left", margin: "9px"})
    const child = target.appendChild(document.createElement("span"))
    child.textContent = "nested text"
    const style = target.style.cssText
    const children = Array.from(target.childNodes)
    mockRect(target)
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: vi.fn(() => x === 125 ? [target, document.body] : [child, target, document.body])})
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: child.firstChild!, offset: 0})
    selectNode(target)
    const peer = document.body.appendChild(document.createElement("p"))
    peer.textContent = "Other float anchor"
    mockRect(peer)
    // A projected lane may overlap the source's current rendered box.
    vi.spyOn(editor.features.manipulation, "floatDropTarget").mockReturnValue(peer)
    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0, clientX: 150, clientY: 100}))
    feature.handleMoveDrag(new MouseEvent("mousemove", {button: 0, clientX: x, clientY: 125}))
    expect(target.style.float).toBe("left")
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    feature.handleMoveEnd()
    expect(target.style.cssText).toBe(style)
    expect(target.style.width).toBe("100px")
    expect(target.style.color).toBe("red")
    expect(target.style.position).toBe("")
    expect(target.parentElement).toBe(document.body)
    expect(Array.from(target.childNodes)).toEqual(children)
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
  })

  it.each([[280, "left"], [420, "right"]] as const)("floats media before a paragraph at x=%i", (x, side) => {
    const target = append(document.createElement("img"))
    const paragraph = targetElement()
    paragraph.textContent = "keep text"
    target.style.width = "40px"
    mockRect(target)
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(300, 100, 100, 100))
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: vi.fn(() => [paragraph])})
    selectNode(target)
    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0, clientX: 100, clientY: 100}))
    feature.handleMoveDrag(new MouseEvent("mousemove", {button: 0, clientX: x, clientY: 110, ctrlKey: true}))
    const preview = editor.appendix.querySelector<HTMLElement>("#◆float-drop-preview")!
    expect(preview).not.toBeNull()
    expect(preview.getAttribute("part")).toContain(`float-drop-preview-${side}`)
    expect(parseFloat(preview.style.left)).toBeCloseTo(300 + (side === "left" ? 0 : 60))
    expect(preview.style.top).toBe("100px")
    expect(parseFloat(preview.style.width)).toBeCloseTo(40)
    expect(preview.style.height).toBe("50px")
    expect(hasPresentationState(paragraph, "drop-caret-before") || hasPresentationState(paragraph, "drop-caret-after")).toBe(false)
    feature.handleMoveEnd()
    expect(target.parentElement!.parentElement).toBe(paragraph.parentElement!.parentElement)
    expect(target).toHaveClass(side === "left" ? "ww-float-left" : "ww-float-right")
    expect(paragraph.textContent).toBe("keep text")
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("measures float targets of a long document once per move and releases them on cancel, end and concurrent removal", () => {
    const target = append(document.createElement("img"))
    target.style.width = "40px"
    const paragraphs = Array.from({length: 80}, (_, index) => {
      const paragraph = targetElement()
      paragraph.textContent = `paragraph ${index}`
      vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(300, 100 + index * 120, 100, 100))
      return paragraph
    })
    mockRect(target)
    const targets = () => (editor.features.manipulation as unknown as {floatDropTargets: {byTop?: unknown[]} | null}).floatDropTargets
    selectNode(target)
    const authored = document.body.innerHTML
    const prepare = vi.spyOn(editor.features.manipulation, "prepareFloatDropTargets")
    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0, clientX: 100, clientY: 100}))
    expect(prepare).toHaveBeenCalledTimes(1)
    const prepared = targets()
    expect(prepared?.byTop).toBeDefined()
    // A paragraph far down the document is reached from the stored zones.
    const far = paragraphs[70]
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: vi.fn(() => [far])})
    const top = 100 + 70 * 120
    feature.handleMoveDrag(new MouseEvent("mousemove", {button: 0, clientX: 420, clientY: top + 10, ctrlKey: true}))
    const preview = editor.appendix.querySelector<HTMLElement>("#◆float-drop-preview")!
    expect(preview.getAttribute("part")).toContain("float-drop-preview-right")
    expect(parseFloat(preview.style.top)).toBe(top)
    expect(targets()).toBe(prepared)
    expect(prepare).toHaveBeenCalledTimes(1)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true}))
    expect(targets()).toBeNull()
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    expect(document.body.innerHTML).toBe(authored)

    // A remote edit removes the moving element during the gesture.
    selectNode(target)
    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0, clientX: 100, clientY: 100}))
    expect(targets()).not.toBeNull()
    target.remove()
    expect(() => feature.handleMoveDrag(new MouseEvent("mousemove", {button: 0, clientX: 420, clientY: 110, ctrlKey: true}))).not.toThrow()
    feature.handleMoveEnd()
    expect(targets()).toBeNull()
    expect(paragraphs.every(paragraph => paragraph.parentElement === document.body)).toBe(true)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("moves the float preview between full side margins and removes it on cancellation", () => {
    const target = append(document.createElement("img"))
    const paragraph = targetElement()
    target.style.width = "40px"
    mockRect(target)
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(300, 100, 100, 100))
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: vi.fn(() => [paragraph])})
    selectNode(target)
    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0, clientX: 100, clientY: 100}))

    feature.handleMoveDrag(new MouseEvent("mousemove", {button: 0, clientX: 280, clientY: 110, ctrlKey: true}))
    expect(editor.appendix.querySelector<HTMLElement>("#◆float-drop-preview")!.style.left).toBe("300px")
    feature.handleMoveDrag(new MouseEvent("mousemove", {button: 0, clientX: 420, clientY: 110, ctrlKey: true}))
    const preview = editor.appendix.querySelector<HTMLElement>("#◆float-drop-preview")!
    expect(editor.appendix.querySelectorAll("#◆float-drop-preview")).toHaveLength(1)
    expect(parseFloat(preview.style.left)).toBeCloseTo(360)
    expect(preview.getAttribute("part")).toContain("float-drop-preview-right")

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true}))
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    expect(target.parentElement).toBe(document.body)
  })

  it.each([[110, "before"], [190, "after"]] as const)("uses ordinary %s placement at the target block edges", (y, placement) => {
    const target = append(document.createElement("img"))
    Object.assign(target.style, {float: "right", margin: "5px", maxWidth: "50%", marginBlockStart: "8px", color: "red"})
    const paragraph = targetElement()
    paragraph.textContent = "keep text"
    target.style.width = "40px"
    mockRect(target)
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(300, 100, 100, 100))
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: vi.fn(() => [paragraph])})
    selectNode(target)
    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0, clientX: 100, clientY: 100}))
    feature.handleMoveDrag(new MouseEvent("mousemove", {button: 0, clientX: 350, clientY: y, ctrlKey: true}))

    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    expect(hasPresentationState(paragraph, `drop-caret-${placement}`)).toBe(true)
    feature.handleMoveEnd()

    expect(target.style.float).toBe("")
    expect(target.style.marginLeft).toBe("")
    expect(target.style.marginRight).toBe("")
    expect(target.style.marginBlockStart).toBe("")
    expect(target.style.maxWidth).toBe("")
    expect(target.style.color).toBe("red")
    expect(target.parentElement).toBe(paragraph.parentElement)
    expect(target[placement === "before" ? "nextElementSibling" : "previousElementSibling"]).toBe(paragraph)
    expect(paragraph.textContent).toBe("keep text")
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
  })

  it("places a drag at a normal body gap when hit testing finds no element, with undo/redo", async () => {
    const target = append(document.createElement("picture"))
    target.append(document.createElement("img"))
    Object.assign(target.style, {float: "left", margin: "5px", marginInlineEnd: "8px", maxWidth: "50%", color: "red"})
    const existing = targetElement()
    mockRect(target)
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: vi.fn(() => [])})
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: document.body, offset: document.body.childNodes.length})
    selectNode(target)
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const startingHTML = editor.toHTML(true)
    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0, clientX: 100, clientY: 100}))
    feature.handleMoveDrag(new MouseEvent("mousemove", {button: 0, clientX: 500, clientY: 300, ctrlKey: true}))

    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    feature.handleMoveEnd()
    expect(target.parentElement).toBe(document.body)
    expect(target.previousElementSibling).toBe(existing)
    expect(target.style.float).toBe("")
    expect(target.style.margin).toBe("")
    expect(target.style.marginInlineEnd).toBe("")
    expect(target.style.maxWidth).toBe("")
    expect(target.style.color).toBe("red")
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    const droppedHTML = editor.toHTML(true)
    editor.doc.undo()
    await mutationsDelivered()
    expect(editor.toHTML(true)).toBe(startingHTML)
    editor.doc.redo()
    await mutationsDelivered()
    expect(editor.toHTML(true)).toBe(droppedHTML)
  })

  it("preserves authored styles and structure on a document float drop through undo/redo", async () => {
    const target = targetElement()
    const child = target.appendChild(document.createElement("unfamiliar-node"))
    Object.assign(target.style, {position: "absolute", width: "80px", height: "40px", maxInlineSize: "100px", color: "red"})
    target.style.setProperty("inset", "12px")
    target.classList.add("ww-column-left")
    target.style.setProperty("rotate", "15deg")
    const dropTarget = targetElement()
    mockRect(target)
    vi.spyOn(dropTarget, "getBoundingClientRect").mockReturnValue({left: 300, top: 100, right: 400, bottom: 200, width: 100, height: 100, x: 300, y: 100, toJSON: () => ({})} as DOMRect)
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: vi.fn(() => [dropTarget]),
    })
    selectNode(target)
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const startingHTML = editor.toHTML(true)

    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0, clientX: 100, clientY: 100}))
    feature.handleMoveDrag(new MouseEvent("mousemove", {button: 0, clientX: 280, clientY: 120, ctrlKey: true}))
    feature.handleMoveEnd()
    await mutationsDelivered()
    editor.doc.syncFromDOM()

    expect(target.parentElement).toBe(dropTarget.parentElement)
    expect(dropTarget.previousElementSibling).toBe(target)
    expect(target.style.width).toBe("80px")
    expect(target.style.color).toBe("red")
    expect(target).toHaveClass("ww-float-left")
    expect(target.firstElementChild).toBe(child)
    const droppedHTML = editor.toHTML(true)
    editor.doc.undo()
    await mutationsDelivered()
    expect(editor.toHTML(true)).toBe(startingHTML)
    editor.doc.redo()
    await mutationsDelivered()
    expect(editor.toHTML(true)).toBe(droppedHTML)
  })

  it.each(["absolute", "fixed"])("skips %s elements and their descendants as flow drop anchors", position => {
    const target = targetElement()
    const floating = targetElement("blockquote")
    floating.style.position = position
    const child = floating.appendChild(document.createElement("span"))
    const dropTarget = targetElement()
    mockRect(target)
    vi.spyOn(dropTarget, "getBoundingClientRect").mockReturnValue(new DOMRect(300, 100, 100, 100))
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: vi.fn(() => [child, floating, dropTarget])})
    selectNode(target)
    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0, clientX: 100, clientY: 100}))
    feature.handleMoveDrag(new MouseEvent("mousemove", {button: 0, clientX: 310, clientY: 120, ctrlKey: true}))
    feature.handleMoveEnd()
    expect(dropTarget.previousElementSibling).toBe(target)
    expect(floating.firstElementChild).toBe(child)
    expect(target.parentElement).toBe(document.body)
  })

  it("reverts only properties owned by an Escape-cancelled gesture", () => {
    const target = targetElement()
    Object.assign(target.style, {position: "absolute", width: "100px", height: "50px", left: "0px", top: "0px"})
    selectNode(target)
    mockRect(target)
    vi.spyOn($, "pointFromCoords").mockReturnValue(undefined)
    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0, clientX: 100, clientY: 100}))
    feature.handleMoveDrag(new MouseEvent("mousemove", {button: 0, clientX: 130, clientY: 100}))
    target.style.width = "140px"
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true}))

    expect(target.style.left).toBe("0px")
    expect(target.style.width).toBe("140px")
  })

  it("reverts only properties owned by a pointer-cancelled gesture", () => {
    const target = targetElement()
    Object.assign(target.style, {position: "absolute", width: "100px", height: "50px", left: "0px", top: "0px"})
    selectNode(target)
    mockRect(target)
    vi.spyOn($, "pointFromCoords").mockReturnValue(undefined)
    feature.handleMoveStart(new PointerEvent("pointerdown", {button: 0, pointerId: 7, clientX: 100, clientY: 100}))
    feature.handleMoveDrag(new PointerEvent("pointermove", {button: 0, pointerId: 7, buttons: 1, clientX: 130, clientY: 100}))
    target.style.height = "70px"
    document.dispatchEvent(pointer("pointercancel", {pointerId: 7}))

    expect(target.style.left).toBe("0px")
    expect(target.style.height).toBe("70px")
  })

  it("does not swallow input from a capture-selected authored element", () => {
    const target = targetElement()
    captureNode(target)
    let received = false
    target.addEventListener("input", () => { received = true })
    const event = new Event("input", {bubbles: true, cancelable: true})
    expect(target.dispatchEvent(event)).toBe(true)
    expect(received).toBe(true)
    expect(event.defaultPrevented).toBe(false)
  })

  it("does not style nested static children during z-order changes", () => {
    const target = targetElement()
    const sibling = targetElement()
    const nested = target.appendChild(document.createElement("span")) as HTMLElement
    nested.style.zIndex = "77"
    Object.assign(target.style, {position: "absolute", zIndex: "1"})
    Object.assign(sibling.style, {position: "absolute", zIndex: "2"})

    feature.moveZ(target, true)

    expect(nested.style.zIndex).toBe("77")
    expect(target.style.zIndex).not.toBe("1")
  })
})


describe("SVG canvas cropping", () => {
  function canvas(viewBox = "10 20 200 100", aspect = "none") {
    const target = append(document.createElementNS("http://www.w3.org/2000/svg", "svg"))
    target.setAttribute("viewBox", viewBox)
    target.setAttribute("preserveAspectRatio", aspect)
    target.innerHTML = '<g transform="translate(5 7)"><rect width="40" height="30"/></g><text x="20" y="30">Label</text>'
    target.style.position = "absolute"
    mockRect(target)
    selectNode(target)
    return target
  }
  function start(direction = "down-right") {
    if(!direction.includes("-")) direction = `${direction}-${direction}`
    const handle = feature.overlay.querySelector<HTMLElement>(`#◆transform-overlay-scale-${direction}`)!
    // Exercise the geometry for directions hidden in document layout.
    handle.hidden = false
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
  }
  function drag(options: PointerEventInit = {}) {
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 180, clientY: 140, ...options}))
  }

  it.each([
    {direction: "down-right", box: "10 20 160 80", left: "", top: ""},
    {direction: "up-left", box: "-30 0 240 120", left: "", top: ""},
    {direction: "right", box: "10 20 160 100", left: "", top: ""},
  ])("crops from $direction without changing child geometry", ({direction, box, left, top}) => {
    const target = canvas()
    const child = target.firstElementChild
    const contents = target.innerHTML
    start(direction)
    drag()
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
    expect(target.getAttribute("viewBox")).toBe(box)
    expect(target.style.overflow).toBe("hidden")
    expect(target.style.left).toBe(left)
    expect(target.style.top).toBe(top)
    expect(target.firstElementChild).toBe(child)
    expect(target.innerHTML).toBe(contents)
  })

  it.each(["", "static"])("preserves normal flow when cropping a centered canvas with position %j", position => {
    const target = canvas()
    target.style.position = position
    const rect = vi.mocked(target.getBoundingClientRect).getMockImplementation()!
    vi.mocked(target.getBoundingClientRect).mockImplementation(() => {
      const box = rect.call(target)
      const left = box.left + (100 - box.width) / 2
      return new DOMRect(left, box.top, box.width, box.height)
    })
    start()
    drag()
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
    expect(target.getBoundingClientRect().left).toBe(110)
    expect(target.getBoundingClientRect().top).toBe(100)
    expect(target.getAttribute("viewBox")).toBe("10 20 160 80")
    expect(target.style.position).toBe(position)
    for(const property of ["left", "top", "right", "bottom"]) expect(target.style.getPropertyValue(property)).toBe("")
  })

  it.each(["", "static", "relative", "absolute", "fixed", "sticky"].flatMap(position => [false, true].map(altKey => ({position, altKey}))))("preserves position $position when resizing with Alt=$altKey", ({position, altKey}) => {
    const target = canvas()
    target.style.position = position
    start("up-left")
    drag({altKey})
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
    expect(target.style.position).toBe(position)
    expect(target.style.width).toBe("120px")
    expect(target.style.height).toBe("60px")
    expect(target.getAttribute("viewBox")).toBe(altKey ? "10 20 200 100" : "-30 0 240 120")
    if(!position || position === "static") {
      for(const property of ["left", "top", "right", "bottom"]) expect(target.style.getPropertyValue(property)).toBe("")
    }
  })

  it("switches between cropping and Alt resizing during a drag and cancels both", () => {
    const target = canvas()
    const initial = target.style.cssText
    start()
    drag()
    expect(target.getAttribute("viewBox")).toBe("10 20 160 80")
    drag({altKey: true})
    expect(target.getAttribute("viewBox")).toBe("10 20 200 100")
    expect(target.style.width).toBe("80px")
    expect(target.style.height).toBe("40px")
    expect(target.style.overflow).toBe("")
    drag()
    expect(target.getAttribute("viewBox")).toBe("10 20 160 80")
    document.dispatchEvent(pointer("pointercancel", {pointerId: 3}))
    expect(target.getAttribute("viewBox")).toBe("10 20 200 100")
    expect(target.style.cssText).toBe(initial)
  })

  it("preserves letterboxed content scale and supports centered cropping", () => {
    const target = canvas("0 0 100 100", "xMidYMid meet")
    start()
    drag({ctrlKey: true})
    expect(target.getAttribute("viewBox")).toBe("-10 20 120 60")
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
  })

  it("leaves a concurrently changed viewBox authoritative", () => {
    const target = canvas()
    start()
    drag()
    target.setAttribute("viewBox", "0 0 500 500")
    drag({clientX: 170})
    expect(target.getAttribute("viewBox")).toBe("0 0 500 500")
    expect(target.style.width).toBe("")
  })

  it("undoes and redoes the viewport and dimensions together", async () => {
    const target = canvas()
    target.id = "cropped-canvas"
    editor.doc.syncFromDOM()
    await mutationsDelivered()
    editor.doc.stopCapturing()
    start()
    drag()
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
    await mutationsDelivered()
    editor.doc.undo()
    await mutationsDelivered()
    expect(document.getElementById("cropped-canvas")!.getAttribute("viewBox")).toBe("10 20 200 100")
    editor.doc.redo()
    await mutationsDelivered()
    expect(document.getElementById("cropped-canvas")!.getAttribute("viewBox")).toBe("10 20 160 80")
  })
})


describe.each(["canvas", "slides"] as const)("%s movement grid and guides", mode => {
  function setup(zoom = 1, tag = "test-widget") {
    document.body.className = `ww-${mode}`
    let root = document.body
    if(mode === "slides") {
      const viewport = append(document.createElement("div"))
      viewport.className = "ww-slides-viewport"
      root = viewport.appendChild(document.createElement("section"))
      root.className = "ww-slide"
    }
    root.style.setProperty("zoom", String(zoom))
    vi.spyOn(root, "getBoundingClientRect").mockReturnValue(new DOMRect(30, 40, 640 * zoom, 360 * zoom))
    vi.spyOn(mode === "canvas" ? editor.features.canvas : editor.features.slides, "zoom", "get").mockReturnValue(zoom)
    if(mode === "canvas") vi.spyOn(editor.features.canvas, "clientPoint").mockImplementation((x, y) => ({x: (x - 30) / zoom, y: (y - 40) / zoom}))
    const box = (tag: string, left: number, top: number, width: number, height: number) => {
      const target = root.appendChild(document.createElement(tag))
      target.style.cssText = `position:absolute;left:${left}px;top:${top}px;width:${width}px;height:${height}px`
      vi.spyOn(target, "getBoundingClientRect").mockImplementation(() => new DOMRect(
        30 + parseFloat(target.style.left) * zoom, 40 + parseFloat(target.style.top) * zoom, width * zoom, height * zoom))
      return target
    }
    const target = box(tag, 13, 17, 64, 46)
    target.innerHTML = '<span>Authored</span><!--keep--><unfamiliar-inline title="kept">content</unfamiliar-inline>'
    if(tag.includes("-")) target.attachShadow({mode: "open"}).innerHTML = '<button>Widget UI</button>'
    selectNode(target)
    const start = () => feature.handleMoveStart(pointer("pointerdown", {pointerId: 61, clientX: 100, clientY: 100}))
    const move = (x: number, y: number, modifiers: PointerEventInit = {}) => movePointer(pointer("pointermove", {
      pointerId: 61, clientX: 100 + x * zoom, clientY: 100 + y * zoom, ...modifiers,
    }))
    const end = () => document.dispatchEvent(pointer("pointerup", {pointerId: 61}))
    const overlay = () => editor.appendix.querySelector('[part="transform-movement-overlay"]')
    return {target, root, box, start, move, end, overlay}
  }

  it.each([.5, 1, 1.2, 2])("snaps an off-grid visual box exactly to the dots at zoom %s", zoom => {
    const {target, start, move, end, overlay} = setup(zoom)
    const children = Array.from(target.childNodes)
    start(); move(24, 31)
    expect(parseFloat(target.style.left)).toBeCloseTo(40)
    expect(parseFloat(target.style.top)).toBeCloseTo(40)
    expect(Boolean(overlay()?.querySelector('[part="transform-grid"]'))).toBe(mode === "slides")
    expect(Array.from(target.childNodes)).toEqual(children)
    expect(document.body.querySelector('[part="transform-movement-overlay"]')).toBeNull()
    end()
    expect(overlay()).toBeNull()
  })

  it.each(["edges", "centers"])("aligns %s against live peer boxes and shows supporting lines", alignment => {
    const {target, box, start, move, overlay, end} = setup()
    const peer = box("peer-widget", 203, 147, 100, 80)
    const left = alignment === "edges" ? 139 : 221, top = alignment === "edges" ? 147 : 164
    const x = alignment === "edges" ? 233 : 283, y = alignment === "edges" ? 187 : 227
    start(); move(left - 13 - 3, top - 17 + 4)
    expect(parseFloat(target.style.left)).toBeCloseTo(left)
    expect(parseFloat(target.style.top)).toBeCloseTo(top)
    expect(overlay()?.querySelector('[part~="transform-guide-x"]')).toHaveAttribute("x1", String(x))
    expect(overlay()?.querySelector('[part~="transform-guide-y"]')).toHaveAttribute("y1", String(y))
    peer.remove()
    move(24, 31)
    expect(target.style.left).toBe("40px")
    expect(target.style.top).toBe("40px")
    expect(Array.from(overlay()?.querySelectorAll<SVGLineElement>('[part~="transform-guide"]') ?? [])
      .every(line => line.style.display === "none")).toBe(true)
    end()
  })

  it("reuses peer boxes during a drag and remeasures an externally changed peer", () => {
    const {box, start, move, end} = setup()
    const peer = box("peer-widget", 203, 147, 100, 80)
    const rect = vi.mocked(peer.getBoundingClientRect)
    start(); move(24, 31)
    const first = rect.mock.calls.length
    move(32, 39)
    expect(rect.mock.calls.length).toBe(first)
    peer.style.left = "240px"
    move(40, 47)
    expect(rect.mock.calls.length).toBeGreaterThan(first)
    end()
  })

  it("keeps a moved text item selected without reprocessing its unchanged selection", () => {
    const {target, start, move, end} = setup(1, "p")
    start(); move(24, 31)
    const selection = vi.spyOn(editor.features.selection, "processSelection")
    end()
    expect(selection).not.toHaveBeenCalled()
    expect($.selectedElement).toBe(target)
    expect(feature.target).toBe(target)
    expect(hasPresentationState(target, "element-selected")).toBe(true)
  })

  it("bypasses all snapping with Alt and leaves the locked Shift axis unchanged", () => {
    const {target, box, start, move, end, overlay} = setup()
    box("peer-widget", 203, 147, 100, 80)
    start(); move(123, 134, {altKey: true})
    expect(target.style.left).toBe("136px")
    expect(target.style.top).toBe("151px")
    expect(Array.from(overlay()?.querySelectorAll<SVGLineElement>('[part~="transform-guide"]') ?? [])
      .every(line => line.style.display === "none")).toBe(true)
    move(24, 31, {shiftKey: true})
    expect(target.style.left).toBe("13px")
    expect(target.style.top).toBe("40px")
    end()
  })

  it.each(["release", "Escape", "pointercancel", "removed", "disable", "blur"])("cleans up the grid and guides on %s", ending => {
    const {target, box, start, move, end, overlay} = setup()
    box("peer-widget", 203, 147, 100, 80)
    start(); move(123, 134)
    expect(overlay()).not.toBeNull()
    expect(editor.toHTML(true)).not.toMatch(/◆|transform-grid|transform-guide/)
    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).not.toMatch(/◆|transform-grid|transform-guide/)
    if(ending === "release") end()
    else if(ending === "Escape") document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}))
    else if(ending === "pointercancel") document.dispatchEvent(pointer("pointercancel", {pointerId: 61}))
    else if(ending === "removed") { target.remove(); move(24, 31) }
    else if(ending === "disable") feature.disable()
    else window.dispatchEvent(new Event("blur"))
    expect(overlay()).toBeNull()
    expect(document.body.className).not.toContain("◆transform-moving")
  })
})

describe("queued pointer movement", () => {
  it.each(["document", "canvas", "slides"].flatMap(mode => ["img", "figure", "demo-widget"].flatMap(tag =>
    [false, true].map(pending => ({mode, tag, pending})))))("keeps a quick $tag resize in $mode after released capture (pending frame: $pending)", async ({mode, tag, pending}) => {
    const target = targetElement(tag)
    target.id = "quick-resize"
    target.appendChild(document.createComment("keep"))
    const content = target.innerHTML
    if(mode !== "document") {
      document.body.className = `ww-${mode}`
      Object.assign(target.style, {position: "absolute", left: "0px", top: "0px"})
    }
    if(mode === "slides") {
      const viewport = document.createElement("div"), slide = document.createElement("section")
      viewport.className = "ww-slides-viewport"; slide.className = "ww-slide"
      viewport.append(slide); document.body.append(viewport); slide.append(target)
      flushAnimationFrame()
      editor.features.slides.actions.navigateSlides({type: "navigateSlides", operation: "actual-size"})
    }
    Object.assign(target.style, {width: "100px", height: "50px"})
    mockRect(target)
    if(tag === "demo-widget") captureNode(target)
    else selectNode(target)
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const initial = editor.toHTML(true)
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 81, clientX: 200, clientY: 150}))
    movePointer(pointer("pointermove", {pointerId: 81, buttons: 1, clientX: 180, clientY: 140}))
    expect(target.getBoundingClientRect().width).toBeLessThan(100)
    if(pending) queuePointer(pointer("pointermove", {pointerId: 81, buttons: 1, clientX: 160, clientY: 130}))
    handle.dispatchEvent(pointer("lostpointercapture", {pointerId: 81, buttons: 0}))
    const resized = target.getAttribute("style")
    expect(target.getBoundingClientRect().width).toBe(pending ? 60 : 80)
    expect(target.innerHTML).toBe(content)
    expect(hasPresentationState(document.body, "transform-scaling-nwse")).toBe(false)
    document.dispatchEvent(pointer("pointerup", {pointerId: 81}))
    flushAnimationFrame()
    expect(target.getAttribute("style")).toBe(resized)
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    const final = editor.toHTML(true)
    expect(final).not.toMatch(/◆|transform-overlay/)
    expect(editor.doc.body.toString()).not.toMatch(/◆|transform-overlay/)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(initial)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(final)
  })

  it.each(["held", "pointercancel", "changed", "removed", "replaced", "reparented", "other-pointer"])("handles %s during a quick resize without committing an invalid gesture", scenario => {
    const target = targetElement("img")
    Object.assign(target.style, {width: "100px", height: "50px"})
    mockRect(target)
    selectNode(target)
    const initial = target.getAttribute("style")
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 82, clientX: 200, clientY: 150}))
    movePointer(pointer("pointermove", {pointerId: 82, buttons: 1, clientX: 180, clientY: 140}))
    queuePointer(pointer("pointermove", {pointerId: 82, buttons: 1, clientX: 160, clientY: 130}))
    if(scenario === "changed") target.style.maxWidth = "777px"
    else if(scenario === "removed") target.remove()
    else if(scenario === "replaced") target.replaceWith(target.cloneNode(true))
    else if(scenario === "reparented") append(document.createElement("section")).append(target)
    handle.dispatchEvent(pointer(scenario === "pointercancel" ? "pointercancel" : "lostpointercapture", {
      pointerId: scenario === "other-pointer" ? 99 : 82, buttons: scenario === "held" ? 1 : 0,
    }))
    if(scenario === "other-pointer") {
      expect(target.getBoundingClientRect().width).toBe(80)
      document.dispatchEvent(pointer("pointerup", {pointerId: 82}))
      expect(target.getBoundingClientRect().width).toBe(60)
    }
    else if(scenario === "changed") {
      expect(target.style.maxWidth).toBe("777px")
      expect(target.style.height).toBe("50px")
    }
    else expect(target.getAttribute("style")).toBe(initial)
    expect(hasPresentationState(document.body, "transform-scaling-nwse")).toBe(false)
  })

  it.each(["move", "resize", "rotate"] as const)("applies only the latest %s input once per frame", mode => {
    const canvas = mode !== "resize"
    if(canvas) {
      document.body.classList.add("ww-canvas")
      vi.spyOn(editor.features.canvas, "active", "get").mockReturnValue(true)
    }
    const target = targetElement(mode === "resize" ? "img" : "p")
    if(canvas) Object.assign(target.style, {position: "absolute", left: "0px", top: "0px", width: "100px", height: "50px"})
    mockRect(target)
    selectNode(target)

    const pointerId = 71
    const start = pointer("pointerdown", {pointerId, clientX: 100, clientY: 100})
    if(mode === "move") feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-mover")!.dispatchEvent(start)
    else if(mode === "resize") feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!.dispatchEvent(start)
    else feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-rotator")!.dispatchEvent(start)

    const drag = mode === "move" ? vi.spyOn(feature, "handleMoveDrag")
      : mode === "resize" ? vi.spyOn(feature, "handleScaleDrag") : vi.spyOn(feature, "handleRotateDrag")
    queuePointer(pointer("pointermove", {pointerId, clientX: 115, clientY: 110}))
    queuePointer(pointer("pointermove", {pointerId, clientX: 135, clientY: 125}))
    expect(drag).not.toHaveBeenCalled()

    flushAnimationFrame()
    expect(drag).toHaveBeenCalledOnce()
    expect(drag.mock.calls[0][0]).toMatchObject({clientX: 135, clientY: 125})
    document.dispatchEvent(pointer("pointerup", {pointerId}))
  })

  it("discovers paused animations before coalesced gesture writes and refreshes geometry", () => {
    const target = targetElement("img")
    Object.assign(target.style, {width: "100px", height: "50px"})
    mockRect(target)
    selectNode(target)
    const pointerId = 76
    feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
      .dispatchEvent(pointer("pointerdown", {pointerId, clientX: 200, clientY: 150}))
    queuePointer(pointer("pointermove", {pointerId, clientX: 220, clientY: 160}))

    const order: string[] = []
    const animation = {effect: {target: document.body}, playState: "paused"} as unknown as Animation
    const originalGetAnimations = Object.getOwnPropertyDescriptor(document, "getAnimations")
    Object.defineProperty(document, "getAnimations", {configurable: true, value: () => { order.push("discover"); return [animation] }})
    vi.spyOn(feature, "handleScaleDrag").mockImplementation(() => { order.push("write") })
    vi.spyOn(feature, "updateInfo").mockImplementation(() => { order.push("refresh") })

    try {
      flushAnimationFrame()
      expect(order.indexOf("discover")).toBeLessThan(order.indexOf("write"))
      expect(order).toContain("refresh")
      document.dispatchEvent(pointer("pointerup", {pointerId}))
    } finally {
      if(originalGetAnimations) Object.defineProperty(document, "getAnimations", originalGetAnimations)
      else Reflect.deleteProperty(document, "getAnimations")
    }
  })

  it("commits the latest queued move and terminal release coordinates as one undo step", async () => {
    document.body.classList.add("ww-canvas")
    vi.spyOn(editor.features.canvas, "active", "get").mockReturnValue(true)
    const target = targetElement()
    Object.assign(target.style, {position: "absolute", left: "0px", top: "0px", width: "100px", height: "50px"})
    mockRect(target)
    selectNode(target)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const initial = editor.toHTML(true)
    const pointerId = 72
    const captions = vi.spyOn(editor.features.layout, "refreshFigureLayout")
    feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-mover")!
      .dispatchEvent(pointer("pointerdown", {pointerId, clientX: 100, clientY: 100}))
    queuePointer(pointer("pointermove", {pointerId, clientX: 120, clientY: 100}))
    expect(target.style.left).toBe("0px")
    document.dispatchEvent(pointer("pointerup", {pointerId, clientX: 130, clientY: 100}))
    expect(target.style.left).toBe("40px")
    expect(captions).toHaveBeenCalledWith(target)
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    const changed = editor.toHTML(true)
    expect(changed).not.toBe(initial)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(initial)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(changed)
  })

  it.each(["pointercancel", "Escape", "disable", "removed", "replaced", "remote style change", "permission revoked"] as const)("drops queued movement on %s before the next frame", async ending => {
    document.body.classList.add("ww-canvas")
    vi.spyOn(editor.features.canvas, "active", "get").mockReturnValue(true)
    const target = targetElement()
    target.id = "queued-move"
    Object.assign(target.style, {position: "absolute", left: "0px", top: "0px", width: "100px", height: "50px"})
    mockRect(target)
    selectNode(target)
    editor.doc.syncFromDOM()
    const initialStyle = target.style.cssText
    const pointerId = 73
    feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-mover")!
      .dispatchEvent(pointer("pointerdown", {pointerId, clientX: 100, clientY: 100}))
    queuePointer(pointer("pointermove", {pointerId, clientX: 140, clientY: 130}))

    if(ending === "pointercancel") document.dispatchEvent(pointer("pointercancel", {pointerId}))
    else if(ending === "Escape") document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}))
    else if(ending === "disable") feature.disable()
    else if(ending === "removed") target.remove()
    else if(ending === "replaced") target.replaceWith(target.cloneNode(true))
    else if(ending === "permission revoked") vi.spyOn(editor, "allows").mockReturnValue(false)
    else {
      const [shared] = [...editor.doc.body.createTreeWalker(node => node instanceof Y.XmlElement && node.getAttribute("id") === target.id)]
      editor.doc.doc.transact(() => (shared as Y.XmlElement).setAttribute("style", "position: absolute; left: 77px; top: 0px; width: 100px; height: 50px"), "remote-test")
      await mutationsDelivered()
    }

    flushAnimationFrame()
    if(ending === "remote style change") expect(target.style.left).toBe("77px")
    else if(ending === "removed" || ending === "replaced") expect(target.isConnected).toBe(false)
    else expect(target.style.cssText).toBe(initialStyle)
    expect(document.body.className).not.toContain("◆transform-moving")
    expect(presentationStateElements(document, "transform-moving")).toHaveLength(0)
  })

  it.each(["move", "resize"] as const)("does not write styles again for an identical %s frame", mode => {
    const isMove = mode === "move"
    if(isMove) {
      document.body.classList.add("ww-canvas")
      vi.spyOn(editor.features.canvas, "active", "get").mockReturnValue(true)
    }
    const target = targetElement(isMove ? "p" : "img")
    if(isMove) Object.assign(target.style, {position: "absolute", left: "0px", top: "0px", width: "100px", height: "50px"})
    else Object.assign(target.style, {width: "100px", height: "50px"})
    mockRect(target)
    selectNode(target)
    const pointerId = 74
    const start = pointer("pointerdown", {pointerId, clientX: 200, clientY: 150})
    if(isMove) feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-mover")!.dispatchEvent(start)
    else feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!.dispatchEvent(start)
    const observer = new MutationObserver(() => {})
    observer.observe(target, {attributes: true, attributeFilter: ["style"]})
    const x = isMove ? 220 : 220
    movePointer(pointer("pointermove", {pointerId, clientX: x, clientY: 150}))
    observer.takeRecords()
    movePointer(pointer("pointermove", {pointerId, clientX: x, clientY: 150}))
    expect(observer.takeRecords()).toHaveLength(0)
    observer.disconnect()
    document.dispatchEvent(pointer("pointerup", {pointerId}))
  })

  it("reuses visible snap guide nodes across identical frames", () => {
    document.body.classList.add("ww-canvas")
    vi.spyOn(editor.features.canvas, "active", "get").mockReturnValue(true)
    const target = targetElement()
    Object.assign(target.style, {position: "absolute", left: "13px", top: "17px", width: "64px", height: "46px"})
    mockRect(target)
    const peer = targetElement("peer-widget")
    Object.assign(peer.style, {position: "absolute", left: "203px", top: "147px", width: "100px", height: "80px"})
    mockRect(peer)
    selectNode(target)
    const pointerId = 75
    feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-mover")!
      .dispatchEvent(pointer("pointerdown", {pointerId, clientX: 100, clientY: 100}))
    movePointer(pointer("pointermove", {pointerId, clientX: 223, clientY: 234}))
    const overlay = editor.appendix.querySelector('[part="transform-movement-overlay"]')!
    const guideX = overlay.querySelector('[part~="transform-guide-x"]')
    const guideY = overlay.querySelector('[part~="transform-guide-y"]')
    expect(guideX).not.toBeNull()
    expect(guideY).not.toBeNull()
    movePointer(pointer("pointermove", {pointerId, clientX: 223, clientY: 234}))
    expect(overlay.querySelector('[part~="transform-guide-x"]')).toBe(guideX)
    expect(overlay.querySelector('[part~="transform-guide-y"]')).toBe(guideY)
    document.dispatchEvent(pointer("pointerup", {pointerId}))
  })
})
