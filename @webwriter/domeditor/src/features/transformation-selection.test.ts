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

describe("selection-owned transformation", () => {
  it("uses the measured box for both frame and selection when anchor sizing is unavailable", ({onTestFinished}) => {
    vi.stubGlobal("CSS", Object.assign(Object.create(CSS), {supports: (_property: string, value?: string) => value !== "anchor-size(width)"}))
    onTestFinished(() => { vi.unstubAllGlobals() })
    const paragraph = targetElement()
    mockRect(paragraph, {left: 52, top: 85, width: 231, height: 48})
    selectNode(paragraph)
    expect(feature.target).toBe(paragraph)
    const check = (top: number) => {
      for(const outline of [feature.overlay, editor.features.selection.selectionCaret!]) {
        expect([outline.style.left, outline.style.top, outline.style.width, outline.style.height], outline.getAttribute("part")!)
          .toEqual(["52px", `${top}px`, "231px", "48px"])
      }
    }
    check(85)
    paragraph.style.top = "-20px"
    feature.refreshGeometry()
    flushAnimationFrame()
    check(65)
  })

  it.each(["img", "video"])("reveals and restores previously cropped %s content outside its frame", tag => {
    const media = targetElement(tag) as HTMLImageElement | HTMLVideoElement
    media.setAttribute("src", "media.mp4")
    Object.defineProperties(media, tag === "img"
      ? {naturalWidth: {value: 200}, naturalHeight: {value: 100}, complete: {value: true}}
      : {videoWidth: {value: 200}, videoHeight: {value: 100}, readyState: {value: 2}})
    media.style.cssText = "width:160px;height:80px;object-fit:fill;object-position:0% 0%;object-view-box:inset(10%)"
    mockRect(media, {width: 160, height: 80})
    captureNode(media)
    const preview = feature.overlay.querySelector<HTMLCanvasElement>("canvas")!
    const context = {clearRect: vi.fn(), drawImage: vi.fn()}
    vi.spyOn(preview, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    for(const [direction, dx, dy] of [["up-left", -100, -100], ["down-right", 100, 100]] as const) {
      const before = editor.toHTML(true)
      feature.overlay.querySelector<HTMLElement>(`#◆transform-overlay-crop-${direction}`)!
        .dispatchEvent(pointer("pointerdown", {pointerId: 42, clientX: 100, clientY: 100}))
      expect(preview.hidden).toBe(false)
      if(direction === "up-left") {
        expect(preview.style.left).toBe("-12.5%")
        expect(preview.style.width).toBe("125%")
      }
      movePointer(pointer("pointermove", {pointerId: 42, clientX: 100 + dx, clientY: 100 + dy}))
      expect(editor.toHTML(true)).toBe(before)
      expect(preview.getRootNode()).toBe(editor.appendix)
      document.dispatchEvent(pointer("pointerup", {pointerId: 42}))
      expect(preview.hidden).toBe(true)
      expect(preview.width).toBe(0)
      expect(editor.features.selection.captureSelectedElement).toBe(media)
    }
    expect(media.style.getPropertyValue("object-view-box")).toBe("inset(0% 0% 0% 0%)")
    expect(media.style.width).toBe("200px")
    expect(media.style.height).toBe("100px")
    expect(editor.toHTML(true)).not.toContain("crop-preview")
    editor.doc.syncFromDOM()
    const restored = editor.toHTML(true)
    editor.doc.undo()
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(restored)
  })

  it("restores the figure frame, source dimensions and margins when a crop drag is cancelled", () => {
    const figure = targetElement("figure")
    figure.style.width = "360px"
    figure.innerHTML = '<picture style="width: 360px; height: 200px;"><img src="photo.png" style="width: 360px; height: 200px; object-view-box: inset(5%);"></picture><figcaption>Caption</figcaption>'
    const image = figure.querySelector("img")!
    mockRect(figure, {width: 360, height: 224})
    mockRect(figure.querySelector("picture")!, {width: 360, height: 200})
    mockRect(image, {width: 360, height: 200})
    selectNode(figure)
    const before = editor.toHTML(true)
    feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-crop-up-left")!
      .dispatchEvent(pointer("pointerdown", {pointerId: 42, clientX: 100, clientY: 100}))
    movePointer(pointer("pointermove", {pointerId: 42, clientX: 136, clientY: 120}))
    expect(figure.style.maxWidth).toBe("")
    expect(figure.style.maxHeight).toBe("")
    expect(figure.style.width).toBe("360px")
    expect(figure.style.display).toBe("")
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}))
    expect(editor.toHTML(true)).toBe(before)
    expect(figure.outerHTML).not.toContain("--ww-crop")
  })

  it("fits selection and transform geometry to the visible crop without scaling the source", () => {
    const video = targetElement("video")
    video.setAttribute("src", "movie.mp4")
    video.style.cssText = "width: 360px; height: 200px; object-view-box: inset(15% 20% 25% 10%)"
    mockRect(video, {left: 10, top: 20, width: 360, height: 200})
    selectNode(video)
    const geometry = feature.boxGeometry(video)
    expect(geometry.width).toBeCloseTo(360)
    expect(geometry.height).toBeCloseTo(200)
    expect(geometry.rect.left).toBeCloseTo(10)
    expect(geometry.rect.top).toBeCloseTo(20)
    expect(parseFloat(feature.overlay.style.width)).toBeCloseTo(360)
    expect(parseFloat(feature.overlay.style.height)).toBeCloseTo(200)
    expect(feature.boxGeometry(video, false).width).toBe(360)
    expect(feature.boxGeometry(video, false).height).toBe(200)
  })

  it.each([
    ["up-left", "18% 10% 10% 18%"],
    ["down-right", "10% 18% 18% 10%"],
  ])("drags the %s media crop handle using ordinary max-size constraints", (direction, expected) => {
    const video = targetElement("video")
    video.setAttribute("src", "movie.mp4")
    video.style.width = "200px"
    video.style.height = "100px"
    video.style.setProperty("object-view-box", "inset(10%)", "important")
    mockRect(video, {width: 200, height: 100})
    selectNode(video)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const handles = feature.overlay.querySelectorAll<HTMLElement>('[data-transform-mode="crop"]')
    expect(Array.from(handles, handle => handle.dataset.cropDirection)).toEqual(["up-left", "down-right"])
    expect(feature.overlay.querySelector<HTMLElement>('.◆transform-overlay-crop-frame')!.hidden).toBe(false)
    const handle = feature.overlay.querySelector<HTMLElement>(`#◆transform-overlay-crop-${direction}`)!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 42, clientX: 100, clientY: 100}))
    expect(hasPresentationState(document.body, `transform-cropping-${direction}`)).toBe(true)
    movePointer(pointer("pointermove", {pointerId: 42, clientX: direction === "up-left" ? 110 : 90, clientY: direction === "up-left" ? 105 : 95}))
    expect(video.style.maxWidth).toBe("")
    expect(video.style.maxHeight).toBe("")
    expect(feature.boxGeometry(video, false).width).toBe(200)
    expect(feature.boxGeometry(video, false).height).toBe(100)
    movePointer(pointer("pointermove", {pointerId: 42, clientX: direction === "up-left" ? 120 : 80, clientY: direction === "up-left" ? 110 : 90}))
    expect(video.style.maxWidth).toBe("")
    expect(video.style.maxHeight).toBe("")
    expect(video.style.getPropertyValue("object-view-box")).toBe("inset(10%)")
    const masks = feature.overlay.querySelectorAll<HTMLElement>("[data-crop-mask]")
    expect(masks).toHaveLength(4)
    expect(Array.from(masks).every(mask => !mask.hidden)).toBe(true)
    const topMask = feature.overlay.querySelector<HTMLElement>('[data-crop-mask="top"]')!
    const leftMask = feature.overlay.querySelector<HTMLElement>('[data-crop-mask="left"]')!
    expect(topMask.style.height).toBe(direction === "up-left" ? "22.5%" : "12.5%")
    expect(leftMask.style.top).toBe(direction === "up-left" ? "10%" : "0%")
    expect(leftMask.style.height).toBe("90%")
    expect(editor.toHTML(true)).not.toContain("◆transform-crop-preview")
    expect(document.body.querySelector("[data-crop-mask]")).toBeNull()
    document.dispatchEvent(pointer("pointerup", {pointerId: 42}))
    expect(video).not.toHaveClass("◆transform-crop-preview")
    expect(video.style.getPropertyPriority("object-view-box")).toBe("important")
    expect(Array.from(masks).every(mask => mask.hidden)).toBe(true)
    expect(document.body.className).not.toContain("◆transform-cropping-")
    expect(video.style.getPropertyValue("object-view-box")).toBe(`inset(${expected})`)
    expect(parseFloat(video.style.maxWidth)).toBeCloseTo(180)
    expect(parseFloat(video.style.maxHeight)).toBeCloseTo(90)
    expect(video.style.width).toBe("180px")
    expect(video.style.height).toBe("90px")
    expect(video.style.left).toBe("")
    const changed = editor.toHTML(true)
    expect(changed).not.toContain("◆")
    expect(changed).not.toContain("transform-overlay")
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(changed)
  })

  it("reveals stylesheet crops during preview and cleans up a click without a drag", () => {
    const sheet = document.createElement("style")
    sheet.textContent = "video { object-view-box: inset(12% 8%) }"
    document.head.append(sheet)
    try {
      const video = targetElement("video")
      video.setAttribute("src", "movie.mp4")
      mockRect(video, {width: 200, height: 100})
      selectNode(video)
      feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-crop-up-left")!
        .dispatchEvent(pointer("pointerdown", {pointerId: 42, clientX: 100, clientY: 100}))
      const topMask = feature.overlay.querySelector<HTMLElement>('[data-crop-mask="top"]')!
      expect(parseFloat(topMask.style.height)).toBeCloseTo(12 / 76 * 100)
      document.dispatchEvent(pointer("pointerup", {pointerId: 42}))
      expect(video).not.toHaveClass("◆transform-crop-preview")
      expect(video.style.getPropertyValue("object-view-box")).toBe("")
      expect(video.style.maxWidth).toBe("")
      expect(topMask.hidden).toBe(true)
    }
    finally { sheet.remove() }
  })

  it("preserves size constraints changed concurrently during a crop", () => {
    const video = targetElement("video")
    video.setAttribute("src", "movie.mp4")
    video.style.cssText = "width: 200px; height: 100px; max-width: 200px; max-height: 100px"
    mockRect(video, {width: 200, height: 100})
    selectNode(video)
    feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-crop-up-left")!
      .dispatchEvent(pointer("pointerdown", {pointerId: 42, clientX: 100, clientY: 100}))
    movePointer(pointer("pointermove", {pointerId: 42, clientX: 120, clientY: 110}))
    expect(video.style.maxWidth).toBe("200px")
    expect(video.style.maxHeight).toBe("100px")
    video.style.maxWidth = "170px"
    document.dispatchEvent(pointer("pointerup", {pointerId: 42}))
    expect(video.style.maxWidth).toBe("170px")
    expect(video.style.maxHeight).toBe("100px")
    expect(video.style.getPropertyValue("object-view-box")).toBe("")
  })

  it("does not overwrite a container resized concurrently during a crop", () => {
    const picture = targetElement("picture")
    picture.innerHTML = '<img src="photo.png" style="width:200px;height:100px">'
    const image = picture.querySelector("img")!
    mockRect(picture, {width: 200, height: 100})
    mockRect(image, {width: 200, height: 100})
    selectNode(picture)
    feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-crop-up-left")!
      .dispatchEvent(pointer("pointerdown", {pointerId: 42, clientX: 100, clientY: 100}))
    movePointer(pointer("pointermove", {pointerId: 42, clientX: 120, clientY: 110}))
    picture.style.maxWidth = "150px"
    document.dispatchEvent(pointer("pointerup", {pointerId: 42}))
    expect(picture.style.maxWidth).toBe("150px")
    expect(image.style.getPropertyValue("object-view-box")).toBe("")
    expect(image.style.width).toBe("200px")
    expect(document.body.className).not.toContain("◆transform-cropping-")
  })

  it.each(["Escape", "pointercancel", "disable", "replace", "concurrent", "source removal"])("cleans up a media crop gesture after %s", outcome => {
    const picture = targetElement("picture")
    picture.textContent = ""
    const image = document.createElement("img")
    image.src = "photo.png"
    image.style.setProperty("object-view-box", "inset(5%)", "important")
    picture.append(image)
    mockRect(picture, {width: 200, height: 100})
    mockRect(image, {width: 200, height: 100})
    selectNode(picture)
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-crop-up-left")!
    const preview = feature.overlay.querySelector<HTMLCanvasElement>("canvas")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 42, clientX: 100, clientY: 100}))
    movePointer(pointer("pointermove", {pointerId: 42, clientX: 120, clientY: 110}))
    expect(image.style.getPropertyValue("object-view-box")).toBe("inset(5%)")
    expect(image.style.getPropertyPriority("object-view-box")).toBe("important")
    image.style.color = "red"
    if(outcome === "Escape") document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}))
    else if(outcome === "disable") feature.disable()
    else {
      if(outcome === "concurrent") image.style.setProperty("object-view-box", "inset(20%)")
      if(outcome === "replace") image.replaceWith(document.createElement("img"))
      if(outcome === "source removal") image.removeAttribute("src")
      const event = pointer(outcome === "pointercancel" ? "pointercancel" : "pointermove", {pointerId: 42, clientX: 130, clientY: 120})
      if(outcome === "pointercancel") document.dispatchEvent(event)
      else movePointer(event)
    }
    expect(image.style.getPropertyValue("object-view-box")).toBe(outcome === "concurrent" ? "inset(20%)" : "inset(5%)")
    expect(image.style.color).toBe("red")
    expect(image).not.toHaveClass("◆transform-crop-preview")
    expect(image.style.getPropertyPriority("object-view-box")).toBe(outcome === "concurrent" ? "" : "important")
    expect(document.body.className).not.toContain("◆transform-cropping-")
    expect(preview.hidden).toBe(true)
    expect(preview.width).toBe(0)
    expect(document.querySelector('[class*="◆transform-scaling"]')).toBeNull()
    if(outcome === "replace") expect(picture.querySelector("img")!.hasAttribute("style")).toBe(false)
    if(outcome === "disable") expect(editor.appendix.querySelector("#◆transform-overlay")).toBeNull()
  })

  it.each(["p", "audio", "demo-widget"])("does not expose crop handles for %s", tag => {
    const target = targetElement(tag)
    mockRect(target)
    feature.startTransform(target)
    expect(feature.overlay.querySelector<HTMLElement>('.◆transform-overlay-crop-frame')!.hidden).toBe(true)
  })

  it("maps crop movement through rotation and scale, and clamps edges before they cross", () => {
    const video = targetElement("video")
    video.setAttribute("src", "movie.mp4")
    video.style.cssText = "width: 200px; height: 100px; rotate: 90deg; scale: 2; object-view-box: inset(10%)"
    mockRect(video, {width: 200, height: 100})
    selectNode(video)
    feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-crop-up-left")!
      .dispatchEvent(pointer("pointerdown", {pointerId: 42, clientX: 100, clientY: 100}))
    movePointer(pointer("pointermove", {pointerId: 42, clientX: 80, clientY: 140}))
    expect(feature.overlay.querySelector<HTMLElement>('[data-crop-mask="top"]')!.style.height).toBe("22.5%")
    movePointer(pointer("pointermove", {pointerId: 42, clientX: -1000, clientY: 2000}))
    expect(feature.overlay.querySelector<HTMLElement>('[data-crop-mask="top"]')!.style.height).toBe("112.4%")
    document.dispatchEvent(pointer("pointerup", {pointerId: 42}))
    expect(video.style.getPropertyValue("rotate")).toBe("90deg")
    expect(video.style.getPropertyValue("scale")).toBe("2")
  })

  it.each(["p", "demo-widget", "svg"])("element-selects a %s with the Move affordance without moving it", async tag => {
    const target = tag === "svg" ? append(document.createElementNS("http://www.w3.org/2000/svg", "svg")) : targetElement(tag)
    target.innerHTML = tag === "svg" ? '<g><circle r="5"/></g><!--keep-->' : "before<!--keep--><b>target</b><i>after</i>"
    const section = document.createElement("blockquote")
    target.replaceWith(section)
    section.append(target)
    const children = Array.from(target.childNodes)
    mockRect(target)
    captureNode(target)
    const mover = feature.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-mover")!
    expect(mover).toHaveAccessibleName("Move")
    expect(mover.title).toBe("Move")
    expect(mover.dataset.transformMode).toBe("move")
    expect(feature.overlay.querySelector("#◆transform-overlay-selector")).toBeNull()
    mover.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 100, clientY: 100}))
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
    mover.click()

    expect($.selectedElement).toBe(target)
    expect($.isElementSelection).toBe(true)
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    expect(target.parentElement).toBe(section)
    expect(Array.from(target.childNodes)).toEqual(children)
    expect(target.hasAttribute("style")).toBe(false)
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    expect(editor.toHTML(true)).not.toMatch(/◆|transform-overlay/)
    expect(editor.doc.body.toString()).not.toMatch(/◆|transform-overlay/)
    editor.destroy()
    expect(target.getAttribute("class") ?? "").not.toContain("◆")
  })

  it.each(["p", "demo-widget", "svg"])("deletes the current %s and supports undo/redo", async tag => {
    const target = tag === "svg" ? append(document.createElementNS("http://www.w3.org/2000/svg", "svg")) : targetElement(tag)
    target.innerHTML = tag === "svg" ? '<g><circle r="5"/></g><!--keep-->' : 'before<!--keep--><unfamiliar-node>keep</unfamiliar-node>'
    const sibling = targetElement()
    const before = document.createComment("keep sibling")
    target.before(before)
    captureNode(target)
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const initial = editor.toHTML(true)
    const deleter = feature.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-delete")!
    expect(deleter).toHaveAccessibleName("Delete")
    deleter.click()
    expect(target.isConnected).toBe(false)
    expect(sibling.previousSibling).toBe(before)
    expect(target.className?.toString() ?? "").not.toContain("◆")
    expect(feature.target).toBeNull()
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    const deleted = editor.toHTML(true)
    expect(deleted).not.toMatch(/◆|transform-overlay/)
    editor.doc.undo()
    await mutationsDelivered()
    expect(editor.toHTML(true)).toBe(initial)
    editor.doc.redo()
    await mutationsDelivered()
    expect(editor.toHTML(true)).toBe(deleted)
  })

  it("ignores disconnected targets and locked editing on Delete", () => {
    const target = targetElement()
    captureNode(target)
    const deleter = feature.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-delete")!
    target.remove()
    const sibling = targetElement()
    deleter.click()
    expect(sibling.isConnected).toBe(true)
    captureNode(sibling)
    vi.spyOn(editor, "isEditingLocked", "get").mockReturnValue(true)
    deleter.click()
    expect(sibling.isConnected).toBe(true)
  })

  describe.each(["p", "demo-widget"])("%s resize cancellation", tag => {
    it.each(["Escape", "pointercancel", "blur"])("accepts the first Delete activation after %s", ending => {
      const target = targetElement(tag)
      Object.assign(target.style, {width: "100px", height: "50px"})
      mockRect(target)
      captureNode(target)
      const initialStyle = target.style.cssText
      const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
      handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
      movePointer(pointer("pointermove", {pointerId: 3, buttons: 1, clientX: 220, clientY: 170}))
      expect(target.style.maxWidth).toBe("120px")

      if(ending === "Escape") document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}))
      else if(ending === "blur") window.dispatchEvent(new Event("blur"))
      else document.dispatchEvent(pointer("pointercancel", {pointerId: 3}))

      expect(target.style.cssText).toBe(initialStyle)
      expect(editor.features.selection.captureSelectedElement).toBe(target)
      expect(document.body.className).not.toContain("◆transform-")
      // Keyboard/programmatic activation has no intervening pointerdown.
      feature.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-delete")!.click()
      expect(target.isConnected).toBe(false)
      expect(feature.target).toBeNull()
      expect(target.className).not.toContain("◆")
    })
  })

  it("suppresses an anchor drag's trailing click but accepts a fresh click on the same handle", () => {
    document.body.classList.add("ww-canvas")
    const target = targetElement()
    target.style.position = "relative"
    mockRect(target)
    selectNode(target)
    vi.spyOn($, "pointFromCoords").mockReturnValue(undefined)
    const anchor = feature.anchor
    anchor.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 100, clientY: 100}))
    movePointer(pointer("pointermove", {pointerId: 3, buttons: 1, clientX: 130, clientY: 100}))
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}))
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
    anchor.dispatchEvent(new MouseEvent("click", {bubbles: true, composed: true, shiftKey: true}))
    expect(target.style.position).toBe("relative")

    // A second cancellation may have no trailing click at all.
    anchor.dispatchEvent(pointer("pointerdown", {pointerId: 4, clientX: 100, clientY: 100}))
    movePointer(pointer("pointermove", {pointerId: 4, buttons: 1, clientX: 130, clientY: 100}))
    document.dispatchEvent(pointer("pointercancel", {pointerId: 4}))
    anchor.dispatchEvent(pointer("pointerdown", {pointerId: 5}))
    document.dispatchEvent(pointer("pointerup", {pointerId: 5}))
    anchor.dispatchEvent(new MouseEvent("click", {bubbles: true, composed: true, shiftKey: true}))
    expect(target.style.position).toBe("fixed")
  })

  it("clears table-cell selection when the Move affordance selects the table", () => {
    const table = append(document.createElement("table"))
    table.innerHTML = "<tbody><tr><td>A</td><td>B</td></tr></tbody>"
    const cells = table.querySelectorAll("td")
    editor.features.table.selectCells(cells[0], cells[1])
    feature.startTransform(table)
    feature.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-mover")!.click()
    expect($.selectedElement).toBe(table)
    expect(editor.features.table.hasCellSelection).toBe(false)
  })

  it("retains capture if the Move pointer interaction is cancelled", () => {
    const target = targetElement("demo-widget")
    captureNode(target)
    feature.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-mover")!
      .dispatchEvent(pointer("pointerdown", {pointerId: 3}))
    document.dispatchEvent(pointer("pointercancel", {pointerId: 3}))
    expect(editor.features.selection.captureSelectedElement).toBe(target)
    expect(target.hasAttribute("style")).toBe(false)
  })

  it("uses the current target and ignores a disconnected target on Move", () => {
    const first = targetElement(), second = targetElement("demo-widget")
    captureNode(first)
    const mover = feature.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-mover")!
    captureNode(second)
    mover.click()
    expect($.selectedElement).toBe(second)
    captureNode(first)
    first.remove()
    mover.click()
    expect($.selectedElement).not.toBe(first)
    expect(second.isConnected).toBe(true)
  })

  it.each([
    {control: "outline", selector: ".◆transform-overlay-edge"},
    {control: "resize", selector: "#◆transform-overlay-scale-down-right"},
  ])("switches capture to element selection on a $control click, but retains capture on cancellation", ({selector}) => {
    const target = targetElement("demo-widget")
    target.innerHTML = "before<!--keep--><b>target</b><i>after</i>"
    const children = Array.from(target.childNodes)
    const section = document.createElement("blockquote")
    target.replaceWith(section)
    section.append(target)
    mockRect(target)
    for(const ending of ["pointercancel", "pointerup"]) {
      captureNode(target)
      const handle = feature.overlay.querySelector<HTMLElement>(selector)!
      handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 100, clientY: 100}))
      document.dispatchEvent(pointer(ending, {pointerId: 3}))
      if(ending === "pointerup") handle.click()
      expect(editor.features.selection.captureSelectedElement).toBe(ending === "pointercancel" ? target : null)
      if(ending === "pointerup") expect($.selectedElement).toBe(target)
      expect(target.parentElement).toBe(section)
      expect(Array.from(target.childNodes)).toEqual(children)
      expect(target.hasAttribute("style")).toBe(false)
    }
  })

  describe.each(["canvas", "slides"] as const)("selections inside %s items", mode => {
    it.each([
      '<img src="photo.png" draggable="true">',
      '<picture><source srcset="photo.webp"><img src="photo.png"></picture>',
      '<figure><figcaption>Keep caption</figcaption><!--keep--><picture><img src="photo.png"></picture></figure>',
    ])("moves the original image item from its interior (%s)", markup => {
      document.body.innerHTML = markup
      const target = document.body.firstElementChild as HTMLElement
      const image = document.querySelector("img")!
      expect(editor.setDocumentLayout(mode, "document")).toBe(true)
      if(mode === "slides") editor.features.slides.actions.navigateSlides({type: "navigateSlides", operation: "actual-size"})
      Object.assign(target.style, {position: "absolute", left: "0px", top: "0px", width: "100px", height: "50px"})
      mockRect(target)
      const parent = target.parentElement!, children = Array.from(target.childNodes)
      const draggable = image.getAttribute("draggable")
      const start = pointer("pointerdown", {cancelable: true, pointerId: 3, clientX: 150, clientY: 125})
      image.dispatchEvent(start)
      expect(start.defaultPrevented).toBe(true)
      const nativeDrag = new DragEvent("dragstart", {bubbles: true, composed: true, cancelable: true})
      image.dispatchEvent(nativeDrag)
      expect(nativeDrag.defaultPrevented).toBe(true)
      movePointer(pointer("pointermove", {pointerId: 3, buttons: 1, altKey: true, clientX: 170, clientY: 155}))
      document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
      expect(target.parentElement).toBe(parent)
      expect(target.style.left).toBe("20px")
      expect(target.style.top).toBe("30px")
      expect(Array.from(target.childNodes)).toEqual(children)
      expect(Array.from(document.querySelectorAll("img"))).toEqual([image])
      expect(image.getAttribute("draggable")).toBe(draggable)
      expect($.selectedElement).toBe(target)
      expect(hasPresentationState(document.body, "transform-moving")).toBe(false)
    })

    it("keeps a press without movement available for media editing", () => {
      document.body.innerHTML = '<picture><img src="photo.png"></picture>'
      expect(editor.setDocumentLayout(mode, "document")).toBe(true)
      const image = document.querySelector("img")!
      const picture = image.parentElement!
      mockRect(picture)
      const before = picture.style.cssText
      image.dispatchEvent(pointer("pointerdown", {cancelable: true, pointerId: 3, clientX: 150, clientY: 125}))
      image.dispatchEvent(pointer("pointerup", {pointerId: 3, clientX: 150, clientY: 125}))
      image.dispatchEvent(new MouseEvent("click", {bubbles: true, composed: true, button: 0}))
      expect(editor.features.selection.captureSelectedElement).toBe(picture)
      expect(picture.style.cssText).toBe(before)
    })

    it.each(["p", "demo-widget", "svg"])("exposes Delete for a %s item and supports undo/redo", async tag => {
      const target = tag === "svg" ? append(document.createElementNS("http://www.w3.org/2000/svg", "svg")) : targetElement(tag)
      target.innerHTML = tag === "svg" ? '<g><circle r="5"/></g><!--keep-->' : 'before<!--keep--><unfamiliar-node>keep</unfamiliar-node>'
      expect(editor.setDocumentLayout(mode, "document")).toBe(true)
      const sibling = document.createElement("p")
      sibling.textContent = "Keep sibling"
      target.after(sibling)
      captureNode(target)
      await mutationsDelivered()
      editor.doc.syncFromDOM()
      editor.doc.stopCapturing()
      const initial = editor.toHTML(true)
      const deleter = feature.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-delete")!
      expect(deleter.hidden).toBe(false)
      expect(deleter).toHaveAccessibleName("Delete")
      expect(deleter).toHaveAttribute("part", expect.stringContaining("transform-overlay-delete-freeform"))
      expect(deleter.getRootNode()).toBe(editor.appendix)
      deleter.click()
      expect(target.isConnected).toBe(false)
      expect(sibling.isConnected).toBe(true)
      expect(feature.target).toBeNull()
      expect(target.getAttribute("class") ?? "").not.toContain("◆")
      await mutationsDelivered()
      editor.doc.syncFromDOM()
      const deleted = editor.toHTML(true)
      expect(deleted).not.toMatch(/◆|transform-overlay/)
      expect(editor.doc.body.toString()).not.toMatch(/◆|transform-overlay/)
      editor.doc.undo()
      await mutationsDelivered()
      expect(editor.toHTML(true)).toBe(initial)
      editor.doc.redo()
      await mutationsDelivered()
      expect(editor.toHTML(true)).toBe(deleted)
    })

    it("restores dimensions on cancellation and supports undo/redo after resizing", async () => {
      const target = targetElement("figure")
      target.id = "resized-item"
      expect(editor.setDocumentLayout(mode, "document")).toBe(true)
      // These rect mocks model unscaled CSS pixels. Zoom has separate coverage.
      if(mode === "slides") editor.features.slides.actions.navigateSlides({type: "navigateSlides", operation: "actual-size"})
      Object.assign(target.style, {width: "100px", height: "50px", left: "0px", top: "0px"})
      mockRect(target)
      selectNode(target)
      captureNode(target)
      await mutationsDelivered()
      editor.doc.syncFromDOM()
      const initial = target.getAttribute("style")
      const drag = () => {
        feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
          .dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
        movePointer(pointer("pointermove", {pointerId: 3, clientX: 240, clientY: 180}))
      }
      drag()
      expect(target.style.width).toBe("140px")
      document.dispatchEvent(pointer("pointercancel", {pointerId: 3}))
      expect(target.getAttribute("style")).toBe(initial)
      drag()
      document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
      await mutationsDelivered()
      const resized = target.getAttribute("style")
      expect(resized).toContain("width: 140px")
      expect(editor.toHTML(true)).not.toContain("transform-overlay")
      expect(editor.doc.body.toString()).toContain("width: 140px")
      editor.doc.undo()
      await mutationsDelivered()
      expect(document.getElementById("resized-item")!.getAttribute("style")).toBe(initial)
      editor.doc.redo()
      await mutationsDelivered()
      expect(document.getElementById("resized-item")!.getAttribute("style")).toBe(resized)
    })

    it.each([
      {direction: "down-right", dx: 40, dy: 30, width: 140, height: 80},
      {direction: "right-right", dx: 40, dy: 30, width: 140, height: 50},
      {direction: "down-down", dx: 40, dy: 30, width: 100, height: 80},
      {direction: "up-left", dx: -40, dy: -30, width: 140, height: 80},
      {direction: "down-right", dx: -20, dy: -10, width: 80, height: 40},
    ])("changes rendered dimensions with $direction ($dx, $dy)", ({direction, dx, dy, width, height}) => {
      const target = targetElement("demo-widget")
      target.innerHTML = "<span>content</span><!--keep-->"
      const children = Array.from(target.childNodes)
      expect(editor.setDocumentLayout(mode, "document")).toBe(true)
      // These rect mocks model unscaled CSS pixels. Zoom has separate coverage.
      if(mode === "slides") editor.features.slides.actions.navigateSlides({type: "navigateSlides", operation: "actual-size"})
      Object.assign(target.style, {width: "100px", height: "50px", left: "0px", top: "0px"})
      mockRect(target)
      selectNode(target)
      captureNode(target)
      expect(feature.target).toBe(target)
      const before = target.getBoundingClientRect()
      const handle = feature.overlay.querySelector<HTMLElement>(`#◆transform-overlay-scale-${direction}`)!
      handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
      movePointer(pointer("pointermove", {pointerId: 3, clientX: 200 + dx, clientY: 150 + dy}))
      document.dispatchEvent(pointer("pointerup", {pointerId: 3}))

      const after = target.getBoundingClientRect()
      expect(after.width).toBe(width)
      expect(after.height).toBe(height)
      expect(direction.includes("left") ? after.right : after.left).toBe(direction.includes("left") ? before.right : before.left)
      expect(direction.includes("up") ? after.bottom : after.top).toBe(direction.includes("up") ? before.bottom : before.top)
      expect(Array.from(target.childNodes)).toEqual(children)
      expect(document.body.className).not.toContain("◆transform-scaling")
    })

    function item() {
      document.body.innerHTML = "<blockquote><p>Hello <em>world</em></p><p></p><hr><table><tr><td>A</td><td>B</td></tr></table><ul></ul><demo-widget></demo-widget></blockquote>"
      const article = document.querySelector("blockquote")!
      expect(editor.setDocumentLayout(mode, "document")).toBe(true)
      // These rect mocks model unscaled CSS pixels. Zoom has separate coverage.
      if(mode === "slides") editor.features.slides.actions.navigateSlides({type: "navigateSlides", operation: "actual-size"})
      return article
    }

    it.each([[2, 2], [1, 4], [4, 1]])("keeps the text box element-selected after dragging from %i → %i", (anchorOffset, focusOffset) => {
      const article = item(), text = article.querySelector("em")!.firstChild!
      Object.assign(article.style, {position: "absolute", left: "0px", top: "0px", width: "100px", height: "50px"})
      mockRect(article)
      const children = Array.from(article.childNodes), content = cloneWithoutEditorMarkers(article, true).innerHTML
      $.selectRange(text, anchorOffset, text, focusOffset)
      editor.features.selection.processSelection()
      const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-right")!
      handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
      expect($.selectedElement).toBe(article)
      movePointer(pointer("pointermove", {pointerId: 3, buttons: 1, altKey: true, clientX: 220, clientY: 180}))
      document.dispatchEvent(pointer("pointerup", {pointerId: 3, clientX: 220, clientY: 180}))
      expect($.selectedElement).toBe(article)
      expect(article.style.left).toBe("20px")
      expect(article.style.top).toBe("30px")
      expect(Array.from(article.childNodes)).toEqual(children)
      expect(cloneWithoutEditorMarkers(article, true).innerHTML).toBe(content)
    })

    it.each(["pointercancel", "Escape"])("keeps the text box selected when a move ends with %s", outcome => {
      const article = item(), text = article.querySelector("em")!.firstChild!
      Object.assign(article.style, {position: "absolute", left: "0px", top: "0px", width: "100px", height: "50px"})
      mockRect(article)
      $.move(text, 2)
      editor.features.selection.processSelection()
      feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-right")!
        .dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
      movePointer(pointer("pointermove", {pointerId: 3, altKey: true, clientX: 220, clientY: 180}))
      if(outcome === "Escape") document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, key: "Escape"}))
      else document.dispatchEvent(pointer("pointercancel", {pointerId: 3}))
      expect($.selectedElement).toBe(article)
      expect(article.style.left).toBe("0px")
      expect(article.style.top).toBe("0px")
      expect(hasPresentationState(document.body, "transform-moving")).toBe(false)
    })

    it.each(["selection", "remote replacement", "remote text edit", "local text edit"])("respects a concurrent %s while moving a text box", outcome => {
      const article = item(), text = article.querySelector("em")!.firstChild! as Text
      const neighbor = document.createElement("p")
      neighbor.textContent = "Neighbor"
      article.after(neighbor)
      Object.assign(article.style, {position: "absolute", left: "0px", top: "0px", width: "100px", height: "50px"})
      mockRect(article)
      $.move(text, 2)
      editor.features.selection.processSelection()
      feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-right")!
        .dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
      movePointer(pointer("pointermove", {pointerId: 3, altKey: true, clientX: 220, clientY: 180}))
      if(outcome === "selection") $.move(neighbor.firstChild!, 3)
      else if(outcome === "local text edit") text.insertData(0, "local ")
      else {
        editor.doc.syncFromDOM()
        const shared = mode === "canvas" ? editor.doc.body : (editor.doc.body.get(0) as Y.XmlElement).get(0) as Y.XmlElement
        const target = shared.get(0) as Y.XmlElement
        editor.doc.doc.transact(() => {
          if(outcome === "remote replacement") {
            const replacement = target.clone()
            shared.delete(0, 1); shared.insert(0, [replacement])
          }
          else (((target.get(0) as Y.XmlElement).get(1) as Y.XmlElement).get(0) as Y.XmlText).insert(0, "remote ")
        }, "remote-test")
      }
      document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
      if(outcome === "selection") {
        expect(document.getSelection()!.anchorNode).toBe(neighbor.firstChild)
        expect(document.getSelection()!.anchorOffset).toBe(3)
      }
      else if(outcome === "remote replacement") {
        expect(article.isConnected).toBe(false)
        expect(document.getSelection()!.anchorNode).not.toBe(text)
        expect(hasPresentationState(article, "transform-target")).toBe(false)
      }
      else {
        expect($.selectedElement).toBe(article)
        expect(text.data).toBe(outcome === "local text edit" ? "local world" : "remote world")
      }
      expect(neighbor.textContent).toBe("Neighbor")
      expect(hasPresentationState(document.body, "transform-moving")).toBe(false)
    })

    it("selects the whole text box when its border is clicked without dragging", () => {
      const article = item(), text = article.querySelector("em")!.firstChild!
      mockRect(article)
      $.move(text, 2)
      editor.features.selection.processSelection()
      feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-right")!
        .dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
      document.dispatchEvent(pointer("pointerup", {pointerId: 3, clientX: 200, clientY: 150}))
      expect($.selectedElement).toBe(article)
    })

    it.each(["Delete", "Backspace"])("deletes the whole root with %s after clicking its content-selection frame, with undo/redo", async key => {
      const article = item()
      article.id = "deleted-root"
      article.insertAdjacentHTML("beforeend", '<div style="position: absolute"><demo-widget><span>Nested</span></demo-widget><svg><circle r="5"></circle></svg><!--keep--></div>')
      const sibling = document.createElement("p")
      sibling.textContent = "Neighbor"
      article.after(sibling)
      Object.assign(article.style, {left: "0px", top: "0px", width: "100px", height: "50px"})
      mockRect(article)
      captureNode(article.querySelector("demo-widget")!)
      const frame = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-right")!
      frame.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
      document.dispatchEvent(pointer("pointerup", {pointerId: 3, clientX: 200, clientY: 150}))
      expect($.selectedElement).toBe(article)
      expect(editor.features.selection.captureSelectedElement).toBeNull()
      await mutationsDelivered()
      editor.doc.syncFromDOM()
      editor.doc.stopCapturing()
      const contents = cloneWithoutEditorMarkers(article, true)
      const event = new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true})
      document.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect(article.isConnected).toBe(false)
      expect(sibling.isConnected).toBe(true)
      expect(sibling.textContent).toBe("Neighbor")
      await mutationsDelivered()
      editor.doc.syncFromDOM()
      expect(editor.toHTML(true)).not.toContain("deleted-root")
      expect(editor.toHTML(true)).not.toContain("◆")
      editor.doc.undo()
      await mutationsDelivered()
      expect(cloneWithoutEditorMarkers(document.getElementById("deleted-root")!, true).innerHTML).toBe(contents.innerHTML)
      editor.doc.redo()
      await mutationsDelivered()
      expect(document.getElementById("deleted-root")).toBeNull()
      expect(sibling.isConnected).toBe(true)
    })

    it("keeps the interior free of drag surfaces and uses borders for moving and corners for resizing", () => {
      const article = item()
      selectNode(article)
      expect(editor.appendix.querySelector('[part="node-drag-surface"]')).toBeNull()
      selectNode(article.querySelector("p")!)
      expect(editor.appendix.querySelector('[part="node-drag-surface"]')).toBeNull()
      for(const edge of feature.overlay.querySelectorAll<HTMLElement>(".◆transform-overlay-edge")) {
        expect(edge.dataset.transformMode).toBe("move")
        expect(edge.hasAttribute("title")).toBe(false)
      }
      for(const corner of feature.overlay.querySelectorAll<HTMLElement>(".◆transform-overlay-scale")) expect(corner.dataset.transformMode).toBe("scale")
      expect(feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-mover")!.hidden).toBe(true)
      expect(feature.orderer.hidden).toBe(true)
      expect(feature.overlay.querySelectorAll(".◆transform-overlay-midpoint:not([hidden])")).toHaveLength(4)
    })

    it("promotes a table-cell selection to the root and keeps it selected when resizing is cancelled", () => {
      const article = item()
      Object.assign(article.style, {left: "0px", top: "0px", width: "100px", height: "50px"})
      mockRect(article)
      const cells = article.querySelectorAll("td")
      editor.features.table.selectCells(cells[0], cells[1])
      editor.features.selection.processSelection()
      const before = article.style.cssText
      feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
        .dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
      expect($.selectedElement).toBe(article)
      expect(editor.features.table.hasCellSelection).toBe(false)
      movePointer(pointer("pointermove", {pointerId: 3, clientX: 240, clientY: 180}))
      document.dispatchEvent(pointer("pointercancel", {pointerId: 3}))
      expect(article.style.cssText).toBe(before)
      expect($.selectedElement).toBe(article)
      expect(feature.target).toBe(article)
    })

    it.each(["scale-right", "scale-up-up", "scale-down-down", "scale-left-left", "scale-right-right", "scale-down-right", "rotator"])("selects the root from an inner text range and immediately drags %s", control => {
      const article = item(), text = article.querySelector("em")!.firstChild!
      Object.assign(article.style, {position: "absolute", left: "0px", top: "0px", width: "100px", height: "50px"})
      mockRect(article)
      document.getSelection()!.setBaseAndExtent(text, 4, text, 1)
      editor.features.selection.processSelection()
      expect(feature.overlay.getAttribute("part")?.split(/\s+/)).toContain("transform-overlay-content-selected")
      const before = article.style.cssText
      const handle = feature.overlay.querySelector<HTMLElement>(`#◆transform-overlay-${control}`)!
      handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
      expect($.selectedElement).toBe(article)
      expect(editor.features.selection.captureSelectedElement).toBeNull()
      expect(feature.overlay.getAttribute("part")?.split(/\s+/)).not.toContain("transform-overlay-content-selected")
      movePointer(pointer("pointermove", {pointerId: 3, buttons: 1, altKey: true, clientX: 220, clientY: 180}))
      document.dispatchEvent(pointer("pointerup", {pointerId: 3, clientX: 220, clientY: 180}))
      expect(article.style.cssText).not.toBe(before)
      expect(feature.target).toBe(article)
      if(control === "scale-right") {
        expect($.selectedElement).toBe(article)
        expect(article.style.width).toBe("100px"); expect(article.style.height).toBe("50px")
        expect(article.style.left).toBe("20px"); expect(article.style.top).toBe("30px")
      }
      else {
        expect($.selectedElement).toBe(article)
        expect($.isElementSelection).toBe(true)
      }
    })

    it("shows controls for text, empty, gap, virtual-list and cell selections without selecting the item", () => {
      const article = item(), text = article.querySelector("em")!.firstChild!
      mockRect(article)
      const check = () => {
        editor.features.selection.processSelection(undefined, {scrollIntoView: false})
        expect(feature.target).toBe(article)
        expect(hasPresentationState(article, "transform-target")).toBe(true)
        expect(hasPresentationState(article, "element-selected")).toBe(false)
        expect(feature.overlay).not.toHaveAttribute("visibility", "hidden")
        expect(feature.overlay.getAttribute("part")?.split(/\s+/)).toContain("transform-overlay-content-selected")
      }
      $.selectRange(text, 1, text, 4); check()
      expect(document.getSelection()?.toString()).toBe("orl")
      expect($.isTextSelection).toBe(true)
      $.move(article.querySelector("p:empty")!); check()
      expect($.isEmptySelection).toBe(true)
      $.selectGap(article.querySelector("hr")!, "after"); check()
      expect($.isGapSelection).toBe(true)
      $.move(article.querySelector("ul")!); check()
      expect(editor.features.list.isVirtualSelection).toBe(true)
      const cells = article.querySelectorAll("td")
      editor.features.table.selectCells(cells[0], cells[1]); check()
      expect(editor.features.table.hasCellSelection).toBe(true)
      editor.features.table.clearCellSelection()
      editor.features.selection.selectElement(article)
      expect(feature.overlay.getAttribute("part")?.split(/\s+/)).not.toContain("transform-overlay-content-selected")
    })

    it.each(["scale-right", "scale-down-right", "mover", "delete", "arranger", "orderer", "caption", "anchor"])("element-selects on the grey frame's %s affordance", control => {
      const article = item(), text = article.querySelector("em")!.firstChild!
      mockRect(article)
      $.selectRange(text, 1, text, 4)
      editor.features.selection.processSelection()
      expect(feature.overlay.getAttribute("part")?.split(/\s+/)).toContain("transform-overlay-content-selected")
      const handle = feature.overlay.querySelector<HTMLElement>(`#◆transform-overlay-${control}`)!
      handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
      expect($.selectedElement).toBe(article)
      expect(hasPresentationState(article, "element-selected")).toBe(true)
      expect(feature.overlay.getAttribute("part")?.split(/\s+/)).not.toContain("transform-overlay-content-selected")
      document.dispatchEvent(pointer("pointercancel", {pointerId: 3}))
      expect($.selectedElement).toBe(article)
      expect(editor.toHTML(true)).not.toContain("◆")
    })

    it("frames the direct item for nested node and capture selections, then follows another item", () => {
      const article = item(), paragraph = article.querySelector("p")!, widget = article.querySelector("demo-widget")!
      selectNode(paragraph)
      expect($.selectedElement).toBe(paragraph)
      expect(feature.target).toBe(article)
      expect(feature.overlay.getAttribute("part")).not.toContain("transform-overlay-content-selected")
      captureNode(widget)
      expect(editor.features.selection.captureSelectedElement).toBe(widget)
      expect(feature.target).toBe(article)
      expect(feature.overlay.getAttribute("part")).not.toContain("transform-overlay-content-selected")
      const next = document.createElement("p"); next.textContent = "Next"
      article.after(next)
      editor.features.selection.selectDropRange((() => { const range = document.createRange(); range.setStart(next.firstChild!, 1); range.collapse(true); return range })())
      expect(feature.target).toBe(next)
      expect(hasPresentationState(article, "transform-target")).toBe(false)
    })

    it("cleans up disconnected targets and excludes controls from saved and shared content", async () => {
      const article = item()
      $.move(article.querySelector("em")!.firstChild!, 1)
      editor.features.selection.processSelection()
      expect(feature.target).toBe(article)
      expect(editor.toHTML(true)).not.toContain("◆transform-target")
      editor.doc.syncFromDOM()
      expect(editor.doc.body.toString()).not.toContain("◆transform-target")
      article.remove()
      await mutationsDelivered()
      editor.features.selection.processSelection(undefined, {scrollIntoView: false})
      expect(feature.target).not.toBe(article)
      expect(hasPresentationState(article, "transform-target")).toBe(false)
    })
  })

  it("keeps controls hidden for text inside ordinary document content", () => {
    const paragraph = targetElement()
    $.move(paragraph.firstChild!, 2)
    editor.features.selection.processSelection()
    expect(feature.target).toBeNull()
    expect(hasPresentationState(paragraph, "element-selected")).toBe(false)
  })

  it("starts from ordinary element selection", () => {
    const target = targetElement()
    selectNode(target)

    expect(feature.target).toBe(target)
    expect(hasPresentationState(target, "transform-target")).toBe(true)
    expect(feature.overlay).toBe(editor.appendix.querySelector("#◆transform-overlay"))
  })

  it("starts from capture selection and keeps the capture after a completed drag", () => {
    const target = targetElement()
    captureNode(target)
    expect(editor.features.selection.captureSelectedElement).toBe(target)
    expect(feature.target).toBe(target)

    target.style.position = "absolute"
    target.style.width = "100px"
    target.style.height = "50px"
    mockRect(target)
    vi.spyOn($, "pointFromCoords").mockReturnValue(undefined)
    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0, clientX: 100, clientY: 100}))
    feature.handleMoveDrag(new MouseEvent("mousemove", {button: 0, clientX: 120, clientY: 100}))
    feature.handleMoveEnd()

    expect(editor.features.selection.captureSelectedElement).toBe(target)
    expect(feature.target).toBe(target)
  })

  it("keeps all controls in the shadow appendix and hides positioning controls in document layout", () => {
    const target = targetElement()
    target.style.position = "relative"
    selectNode(target)

    expect(document.body.querySelector("#◆transform-overlay")).toBeNull()
    expect(editor.appendix.querySelectorAll(".◆transform-overlay-scale:not([hidden])")).toHaveLength(1)
    expect(editor.appendix.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!.hidden).toBe(false)
    for(const direction of ["up-left", "up-right", "down-left"]) {
      expect(editor.appendix.querySelector<HTMLElement>(`#◆transform-overlay-scale-${direction}`)!.hidden).toBe(true)
    }
    expect(editor.appendix.querySelector<HTMLElement>("#◆transform-overlay-delete")!.hidden).toBe(false)
    for(const direction of ["up-left", "up-right", "down-left", "down-right"]) {
      expect(editor.appendix.querySelector(`#◆transform-overlay-scale-${direction}`)).not.toBeNull()
    }
    expect(editor.appendix.querySelectorAll(".◆transform-overlay-edge")).toHaveLength(4)
    for(const direction of ["up-up", "left-left", "right-right", "down-down"]) {
      expect(editor.appendix.querySelector<HTMLElement>(`#◆transform-overlay-scale-${direction}`)!.hidden).toBe(true)
    }
    expect(editor.appendix.querySelector("#◆transform-overlay-mover")).not.toBeNull()
    expect(editor.appendix.querySelector("#◆transform-overlay-restorer")).toBeNull()
    expect(editor.appendix.querySelector<HTMLElement>("#◆transform-overlay-arranger")).toHaveProperty("hidden", true)
    expect(editor.appendix.querySelector<HTMLElement>("#◆transform-overlay-rotator")).toHaveProperty("hidden", true)
    expect(editor.appendix.querySelector<HTMLElement>("#◆transform-overlay-orderer")).toHaveProperty("hidden", true)

    target.style.position = "absolute"
    feature.updateInfo()
    expect(editor.appendix.querySelector<HTMLElement>("#◆transform-overlay-rotator")).toHaveProperty("hidden", true)
    expect(editor.appendix.querySelector<HTMLElement>("#◆transform-overlay-orderer")).toHaveProperty("hidden", true)
  })

  it("marks the overlay for top placement when the target reaches the viewport top", () => {
    const target = targetElement()
    target.style.position = "absolute"
    let top = 0
    vi.spyOn(target, "getBoundingClientRect").mockImplementation(() => ({
      x: 100, y: top, left: 100, top, right: 200, bottom: top + 50, width: 100, height: 50,
      toJSON: () => ({}),
    } as DOMRect))
    selectNode(target)

    const hasTopPart = () => feature.overlay.getAttribute("part")?.split(/\s+/).includes("transform-overlay-at-top")
    expect(hasTopPart()).toBe(true)
    top = 100
    feature.updateInfo()
    expect(hasTopPart()).toBe(false)
  })

  it("keeps the rotated top-right delete control in the viewport even when rotation still fits above", () => {
    const target = targetElement()
    expect(editor.setDocumentLayout("canvas", "document")).toBe(true)
    Object.assign(target.style, {width: "240px", height: "100px"})
    target.style.setProperty("rotate", "-30deg")
    let top = 35
    vi.spyOn(target, "getBoundingClientRect").mockImplementation(() => new DOMRect(50, top, 257.85, 206.6))
    feature.startTransform(target)
    expect(feature.overlay.getAttribute("part")).toContain("transform-overlay-at-top")
    top = 100
    feature.updateInfo()
    expect(feature.overlay.getAttribute("part")).not.toContain("transform-overlay-at-top")
  })

  it("flips the rotated top-left permissions control inward with the other top controls", () => {
    const target = targetElement()
    expect(editor.setDocumentLayout("canvas", "document")).toBe(true)
    Object.assign(target.style, {width: "240px", height: "100px"})
    target.style.setProperty("rotate", "30deg")
    let top = 35
    vi.spyOn(target, "getBoundingClientRect").mockImplementation(() => new DOMRect(50, top, 257.85, 206.6))
    feature.startTransform(target)
    expect(feature.overlay.getAttribute("part")).toContain("transform-overlay-at-top")
    top = 100
    feature.updateInfo()
    expect(feature.overlay.getAttribute("part")).not.toContain("transform-overlay-at-top")
  })

  it("clears the target and appendix state when selection is deselected", () => {
    const target = targetElement()
    selectNode(target)
    $.selectDocumentStart()
    editor.features.selection.processSelection()

    expect(feature.target).toBeNull()
    expect(hasPresentationState(target, "transform-target")).toBe(false)
    expect(feature.overlay).toHaveAttribute("visibility", "hidden")
  })

  it("clears a disconnected target without touching authored children", async () => {
    const target = targetElement()
    const child = target.appendChild(document.createElement("custom-content"))
    selectNode(target)
    target.remove()
    await Promise.resolve()

    expect(feature.target).toBeNull()
    expect(hasPresentationState(target, "transform-target")).toBe(false)
    expect(target.firstElementChild).toBe(child)
  })
})
