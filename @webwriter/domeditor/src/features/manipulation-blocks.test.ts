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
import {SharedDOMDoc, sharedDOMBody} from "../domdoc"
import { $, cloneWithoutEditorMarkers, getInertDocument } from "../utility"
import {excludedMarkNames} from "../marks"
import {documentSectionNames} from "../document-sections"
import {filterLiveSessionDocument, localDistributionInstruction, writeDistributionConfig} from "../distribution-dom"
import type {DistributionConfig} from "../distribution.js"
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

describe("Board editing boundaries", () => {
  const heading = () => document.querySelector<HTMLHeadingElement>("#board-heading")!
  const firstCard = () => document.querySelector<HTMLElement>("#first-card")!
  const secondCard = () => document.querySelector<HTMLElement>("#second-card")!
  const manipulation = () => editor.features.manipulation

  beforeEach(() => {
    document.body.classList.add("ww-board")
    document.body.innerHTML = '<section class="ww-board-column" id="first-column"><!--keep--><h2 id="board-heading">Column <em>title</em></h2><article class="ww-board-card" id="first-card"><p>One</p><picture id="source"><img alt="Card image"></picture></article><article class="ww-board-card" id="next-card"><p>Next</p></article></section>'
      + '<section class="ww-board-column"><h2>Other column</h2><article class="ww-board-card" id="second-card"><p>Two</p></article></section>'
  })

  it.each([false, true])("applies paragraph styles to the live heading and keeps column sizing separate (grouped: %s)", grouped => {
    const column = heading().parentElement!
    if(grouped) expect(editor.features.board.setGrouping("new", column)).toBe(true)
    column.style.textAlign = "left"
    $.move(heading().querySelector("em")!.firstChild!, 1)
    manipulation().actions.setStyle({type: "setStyle", topLevel: true, styles: {
      "text-align": "right", "text-transform": "uppercase", width: "300px",
    }})
    expect(heading().style.textAlign).toBe("right")
    expect(heading().style.textTransform).toBe("uppercase")
    expect(column.style.textAlign).toBe("left")
    expect(column.style.textTransform).toBe("")
    expect(firstCard().getAttribute("style")).toBeNull()
    expect(column.style.width).toBe("300px")
    const state = manipulation().actions.getStyleState({type: "getStyleState", topLevel: true, properties: ["text-align", "text-transform", "width"]})
    expect(state.inline).toMatchObject({"text-align": {value: "right"}, "text-transform": {value: "uppercase"}, width: {value: "300px"}})
    expect(state.authoredProperties).toContain("text-align")

    $.move(heading().firstChild!, 1)
    manipulation().actions.resetStyle({type: "resetStyle", topLevel: true})
    expect(heading().style.textAlign).toBe("")
    expect(heading().parentElement!.style.width).toBe("")
    expect(column.style.textAlign).toBe("left")

    editor.features.selection.selectElement(heading().parentElement!)
    manipulation().actions.setStyle({type: "setStyle", topLevel: true, styles: {"text-align": "center"}})
    expect(heading().parentElement!.style.textAlign).toBe("center")
    expect(heading().style.textAlign).toBe("")
  })

  it.each([false, true])("rejects element commands in a column heading (whole heading selected: %s)", selected => {
    const title = heading()
    if(selected) editor.features.selection.selectElement(title)
    else $.move(title.querySelector("em")!.firstChild!, 2)
    const html = document.body.innerHTML
    const unavailable = manipulation().unavailableInsertions()
    expect(unavailable).toEqual(expect.arrayContaining(["element:svg", "element:math", "element:table", "element:details"]))
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    editor.features.math.actions.insertMath({type: "insertMath"})
    editor.features.table.actions.insertTable({type: "insertTable", rows: 2, columns: 2})
    editor.features.list.actions.insertDetails({type: "insertDetails"})
    editor.features.media.actions.insertMedia({type: "insertMedia", media: "picture"})
    manipulation().actions.insert({type: "insert", html: "<h2>Another heading</h2>"})
    expect(document.body.innerHTML).toBe(html)

    $.move(firstCard().querySelector("p")!.firstChild!, 1)
    expect(manipulation().unavailableInsertions()).not.toContain("element:svg")
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    expect(firstCard().querySelector("svg")).not.toBeNull()
  })

  it.each(["<strong>Rich title</strong>", "<p>First line</p><p>Second line<svg></svg></p>"])(
    "pastes heading-safe content into the existing heading from %s", html => {
      const title = heading(), column = title.parentElement!
      const structure = Array.from(column.childNodes)
      const data = new DataTransfer()
      data.setData("text/html", html)
      editor.features.selection.selectElement(title)
      editor.doc.syncFromDOM(); editor.doc.stopCapturing()
      title.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
      expect(Array.from(column.childNodes)).toEqual(structure)
      expect(heading()).toBe(title)
      expect(title.innerHTML).toBe(html.startsWith("<strong>") ? "<b>Rich title</b>" : "First line<br>Second line")
      editor.doc.undo()
      expect(heading().innerHTML).toBe("Column <em>title</em>")
    },
  )

  it("encodes only live card hits as drop destinations and keeps the original element on a valid move", () => {
    vi.spyOn(DataTransfer.prototype, "setDragImage").mockImplementation(() => {})
    const source = firstCard().querySelector("picture")!, target = secondCard()
    const hit = vi.spyOn(document, "elementFromPoint").mockReturnValue(heading())
    const caret = vi.spyOn($, "pointFromCoords").mockReturnValue({node: target, offset: 1})
    const begin = () => {
      editor.features.selection.selectElement(source)
      const data = new DataTransfer()
      manipulation().startNodeDrag(transferEvent("dragstart", data) as DragEvent, source)
      expect(manipulation().hasNodeDrag).toBe(true)
      return data
    }

    for(const outside of [heading(), heading().parentElement!, document.body]) {
      const data = begin()
      hit.mockReturnValue(outside)
      outside.dispatchEvent(transferEvent("dragover", data))
      expect(data.dropEffect).toBe("none")
      expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
      outside.dispatchEvent(transferEvent("drop", data))
      expect(source.parentElement).toBe(firstCard())
    }

    const stale = begin()
    hit.mockReturnValue(target)
    target.dispatchEvent(transferEvent("dragover", stale))
    expect(stale.dropEffect).toBe("move")
    hit.mockReturnValue(document.body)
    document.body.dispatchEvent(transferEvent("drop", stale))
    expect(source.parentElement).toBe(firstCard())

    const snapped = begin()
    hit.mockReturnValue(target)
    caret.mockReturnValue({node: heading().firstChild!, offset: 1})
    target.dispatchEvent(transferEvent("dragover", snapped))
    expect(snapped.dropEffect).toBe("none")
    target.dispatchEvent(transferEvent("drop", snapped))
    expect(source.parentElement).toBe(firstCard())

    for(const destination of [document.querySelector<HTMLElement>("#next-card")!, target]) {
      const data = begin()
      hit.mockReturnValue(destination)
      caret.mockReturnValue({node: destination, offset: 1})
      destination.dispatchEvent(transferEvent("dragover", data))
      expect(data.dropEffect).toBe("move")
      destination.dispatchEvent(transferEvent("drop", data))
      expect(source.parentElement).toBe(destination)
      expect(document.querySelectorAll("picture")).toHaveLength(1)
    }
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
  })
})

describe("legacy column groups", () => {
  const groupHTML = '<div class="ww-column-group"><p class="ww-column-left">left</p><p class="ww-column-right">right</p></div><p>outside</p>'
  const mutationsDelivered = () => new Promise<void>(resolve => setTimeout(resolve))

  it("flattens the group and shares its children as siblings", async () => {
    document.body.innerHTML = groupHTML
    $.move(document.body.lastElementChild!.firstChild!, 1)
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    const remote = new Y.Doc()
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
    const body = sharedDOMBody(remote)
    remote.transact(() => body.delete(1, 1))
    Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(remote, Y.encodeStateVector(editor.doc.doc)), "remote-client")
    await mutationsDelivered()
    document.dispatchEvent(new Event("selectionchange"))
    expect(document.querySelector(".ww-column-group")).toBeNull()
    expectBodyToBe('<p class="ww-column-left">left</p><p>outside</p>')
    remote.destroy()
  })

  it("keeps the remaining authored nodes after flattening and a local removal", async () => {
    document.body.innerHTML = groupHTML
    const group = document.querySelector(".ww-column-group")!
    group.insertAdjacentHTML("beforeend", '<!--keep--><unknown-widget custom="yes"></unknown-widget>')
    const widget = group.lastElementChild!, comment = widget.previousSibling
    $.move(document.body.lastElementChild!.firstChild!, 1)
    await mutationsDelivered()
    document.querySelector(".ww-column-right")!.remove()
    await mutationsDelivered()
    expect(document.querySelector(".ww-column-group")).toBeNull()
    expect(document.querySelector("unknown-widget")).toBe(widget)
    expect(widget.previousSibling).toBe(comment)
    expectBodyToBe('<p class="ww-column-left">left</p><!--keep--><unknown-widget custom="yes"></unknown-widget><p>outside</p>')
  })
})

describe("column insertion", () => {
  it.each(["h2", "blockquote", "pre"])("inserts media in normal flow at a caret inside %s", tag => {
    document.body.innerHTML = `<${tag}>before<b>after</b><!--keep--></${tag}>`
    const block = document.body.firstElementChild!
    const bold = block.querySelector("b")!
    $.move(bold.firstChild!, 2)
    const image = document.createElement("img")
    editor.features.manipulation.insert(image)
    expectNoFloat(image)
    expect(block.textContent).toBe(tag === "blockquote" ? "beforeafter" : "beforeaf")
    expect(block.querySelector("b")).toBe(bold)
    const picture = image.parentElement!
    expect(picture.localName).toBe("picture")
    expectNoFloat(picture)
    if(tag === "blockquote") {
      expect(block.contains(picture)).toBe(true)
      expect(document.body.children).toHaveLength(1)
    }
    else {
      expect(document.body.children).toHaveLength(3)
      expect(block.nextElementSibling).toBe(picture)
      expect(picture.nextElementSibling?.textContent).toBe("ter")
    }
    expect(editor.toHTML(true)).toContain("<!--keep-->")
    expect(bold.textContent).toBe(tag === "blockquote" ? "after" : "af")
  })

  it.each(["picture", "video", "audio", "iframe", "custom-widget"].flatMap(tag =>
    ["", "Heading"].flatMap(content => ["ribbon", "node", "fragment", "paste"].map(method => ({tag, content, method}))),
  ))("never automatically floats $tag inserted through $method from heading '$content'", ({tag, content, method}) => {
    if(tag === "custom-widget") editor.schema.extendWidgets([{tagName: tag, editingConfig: {}}])
    document.body.innerHTML = `<section><h1>${content}</h1><!--keep--><p>Neighbor</p></section>`
    const heading = document.querySelector("h1")!, neighbor = document.querySelector("p")!
    const comment = heading.nextSibling!
    $.move(heading, -1)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const html = tag === "iframe" && method === "paste" ? '<iframe src="https://example.test"></iframe>'
      : isMediaType(tag) ? mediaDefaultHTML(tag) : `<${tag}></${tag}>`
    if(method === "ribbon") {
      if(tag === "custom-widget") editor.features.manipulation.actions.insert({type: "insert", html: `<${tag}></${tag}>`})
      else editor.features.manipulation.actions.insertElement({type: "insertElement", tag})
    }
    else if(method === "paste") {
      const clipboardData = new DataTransfer()
      clipboardData.setData("text/html", html)
      document.dispatchEvent(new ClipboardEvent("paste", {clipboardData, bubbles: true, cancelable: true}))
    }
    else {
      const template = document.createElement("template")
      template.innerHTML = html
      const fragment = template.content
      const node = fragment.firstChild!
      if(method === "node") fragment.removeChild(node)
      editor.features.manipulation.insert(method === "node" ? node : fragment)
    }
    const inserted = document.querySelector<HTMLElement>(tag)!
    expect(inserted, `${content} ${method}: ${editor.toHTML(true)}`).not.toBeNull()
    expectNoFloat(inserted)
    expect(inserted.style.getPropertyValue("--ww-float-size")).toBe("")
    expect(heading.textContent).toBe(content)
    expect(neighbor.textContent).toBe("Neighbor")
    expect(comment.isConnected).toBe(true)
    editor.doc.syncFromDOM()
    const result = editor.toHTML(true)
    expect(result).not.toContain("◆")
    expect(JSON.stringify(editor.doc.body.toJSON())).not.toContain("◆")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(result)
  })

  it.each(["", "text*"])("respects widget content declaration %s", content => {
    editor.schema.extendWidgets([{tagName: "float-widget", editingConfig: {content}}])
    const block = document.querySelector("p")!
    block.textContent = "text"
    $.move(block.firstChild!, 2)
    const widget = document.createElement("float-widget")
    editor.features.manipulation.insert(widget)
    expectNoFloat(widget)
    expect(block.textContent).toBe("te")
    expect(widget.nextElementSibling?.textContent).toBe("xt")
  })

  it.each(["", " ", "<br>", "<b></b>"])("does not float insertion at a caret in an empty paragraph: %s", html => {
    document.body.innerHTML = `<p>${html}</p>`
    $.move(document.querySelector("p")!)
    const image = document.createElement("img")
    editor.features.manipulation.insert(image)
    expect(image.style.float).toBe("")
  })

  it("does not apply automatic floating when replacing selected text", () => {
    document.body.innerHTML = "<p>text</p>"
    const text = document.querySelector("p")!.firstChild!
    $.selectRange(text, 1, text, 3)
    const image = document.createElement("img")
    editor.features.manipulation.insert(image)
    expect(image.style.float).toBe("")
  })

  it("sets the far float without changing authored limits and refuses a disconnected container", () => {
    const image = document.createElement("img")
    image.style.float = "left"
    image.style.maxWidth = "30rem"
    image.style.setProperty("--ww-column", "1")
    image.classList.add("authored", "ww-column-left")
    document.body.append(image)
    expect(editor.features.manipulation.setFloat(image, "right")).toBe(true)
    expect(image).toHaveClass("ww-float-right")
    expect(floatSideFromStyles(image.style.float, image.style, image.classList)).toBe("far-right")
    expect(image.style.width).toBe("")
    expect(image.style.getPropertyValue("--ww-float-size")).toBe("")
    expect(image.style.maxWidth).toBe("30rem")
    expect(image.style.getPropertyValue("--ww-column")).toBe("1")
    expect(image).toHaveClass("authored", "ww-column-left")
    const paragraph = document.createElement("p")
    paragraph.textContent = "detached"
    expect(editor.features.manipulation.placeFloat(image, paragraph, "left")).toBe(false)
    expect(image).toHaveClass("ww-float-right")
    expect(paragraph.textContent).toBe("detached")
  })

  it("undoes and redoes media insertion splitting a paragraph", () => {
    document.querySelector("p")!.textContent = "text"
    $.move(document.querySelector("p")!.firstChild!, 2)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    editor.features.manipulation.insert(document.createElement("img"))
    editor.doc.syncFromDOM()
    const inserted = editor.toHTML(true)
    expect(document.querySelector("p")!.nextElementSibling).toBe(document.querySelector("picture"))
    editor.doc.undo()
    expect(document.querySelector("img")).toBeNull()
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(inserted)
  })

  it.each(["far-left", "far-right"] as const)("sets and clears %s using theme classes", side => {
    document.body.innerHTML = '<p>before</p><!--keep--><custom-widget title="Keep"><unfamiliar-node>content</unfamiliar-node></custom-widget><p>after</p>'
    const widget = document.querySelector<HTMLElement>("custom-widget")!
    const siblings = Array.from(document.body.childNodes)
    $.selectElement(widget)
    expect(editor.features.layout.actions.setFloat({type: "setFloat", side})).toBe(true)
    const physicalSide = side === "far-left" ? "left" : "right"
    expect(widget).toHaveClass(physicalSide === "left" ? "ww-float-left" : "ww-float-right")
    expect(widget.style.width).toBe("")
    expect(widget.style.getPropertyValue(`margin-${physicalSide}`)).toBe("")
    expect(floatSideFromStyles(widget.style.float, widget.style, widget.classList)).toBe(side)
    expect(Array.from(document.body.childNodes)).toEqual(siblings)
    expect(widget.innerHTML).toBe("<unfamiliar-node>content</unfamiliar-node>")
    expect(Array.from(widget.attributes, attr => attr.name).sort()).toEqual(["class", "title"])
    expect(editor.toHTML(true)).toContain(physicalSide === "left" ? "ww-float-left" : "ww-float-right")
    expect(editor.features.manipulation.setFloat(widget, "none")).toBe(true)
    expect(widget.classList.contains("ww-float-left") || widget.classList.contains("ww-float-right")).toBe(false)
  })

  it("switches far sides and ordinary floats without retaining the outset or preferred width", () => {
    const image = document.createElement("img")
    document.body.append(image)
    const manipulation = editor.features.manipulation
    manipulation.setFloat(image, "far-left")
    manipulation.setFloat(image, "far-right")
    expect(floatSideFromStyles(image.style.float, image.style, image.classList)).toBe("far-right")
    expect(image.style.marginLeft).toBe("")
    expect(image.style.marginRight).toBe("")
    expect(image.style.width).toBe("")
    manipulation.setFloat(image, "left")
    expect(image.style.marginLeft).toBe("")
    expect(image.style.marginRight).toBe("")
    expect(floatSideFromStyles(image.style.float, image.style, image.classList)).toBe("far-left")
    manipulation.setFloat(image, "none")
    expect(image.getAttribute("style")).toBeNull()
  })

  it("clears far margins after another source removes the native float declaration", () => {
    const target = document.createElement("aside")
    document.body.append(target)
    editor.features.manipulation.setFloat(target, "far-right")
    target.style.removeProperty("float")
    editor.features.manipulation.setFloat(target, "none")
    expect(target.getAttribute("style")).toBeNull()
  })

  it("preserves authored widths and unrelated styles when clearing a far float", () => {
    document.body.innerHTML = '<section><aside style="width: 80px; max-width: 120px; color: red">keep<!--note--></aside></section>'
    const target = document.querySelector("aside")!
    editor.features.manipulation.setFloat(target, "far-right")
    expect(target.style.width).toBe("80px")
    expect(target.style.maxWidth).toBe("120px")
    expect(target.style.getPropertyValue("--ww-float-size")).toBe("80px")
    expect(target.style.getPropertyValue("--ww-float-outset")).toBe("")
    editor.features.manipulation.setFloat(target, "none")
    expect(target.style.width).toBe("80px")
    expect(target.style.maxWidth).toBe("120px")
    expect(target.style.color).toBe("red")
    expect(target.style.margin).toBe("")
    expect(target.style.getPropertyValue("--ww-float-size")).toBe("")
    expect(target.style.getPropertyValue("--ww-float-outset")).toBe("")
    expect(target.style.getPropertyValue("--ww-float-spacing")).toBe("")
    expect(target.innerHTML).toBe("keep<!--note-->")
  })

  it("updates float sizing through physical and logical width controls", () => {
    const target = document.body.appendChild(document.createElement("aside"))
    const manipulation = editor.features.manipulation
    manipulation.setFloat(target, "far-left")
    manipulation.setElementStyles(target, {width: "180px", "margin-top": "12px"})
    expect(target.style.getPropertyValue("--ww-float-size")).toBe("180px")
    expect(target.style.marginTop).toBe("12px")
    manipulation.setElementStyles(target, {"inline-size": "120px"})
    expect(target.style.getPropertyValue("--ww-float-size")).toBe("120px")
    manipulation.setElementStyles(target, {"inline-size": null, width: null})
    expect(target.style.getPropertyValue("--ww-float-size")).toBe("")
    manipulation.setFloat(target, "none")
    expect(target.style.getPropertyValue("--ww-float-size")).toBe("")
  })

  it.each([
    ["margin", "margin-top", "7px", "8px", "margin-right"],
    ["margin", "margin-inline-start", "11px", "8px", "margin-bottom"],
    ["padding", "padding-block-end", "13px", "8px", "padding-left"],
    ["border-width", "border-left-width", "3px", "2px", "border-right-width"],
    ["border-width", "border-block-start-width", "5px", "2px", "border-bottom-width"],
    ["border-style", "border-inline-end-style", "dashed", "solid", "border-top-style"],
    ["border-color", "border-bottom-color", "red", "blue", "border-top-color"],
    ["border-radius", "border-top-left-radius", "4px", "8px", "border-bottom-right-radius"],
    ["border-radius", "border-start-start-radius", "6px", "8px", ""],
  ])("preserves authored %s longhand %s while updating untouched sides", (shorthand, longhand, value, globalValue, untouched) => {
    const target = document.body.appendChild(document.createElement("aside"))
    target.setAttribute("style", `${longhand}: ${value}${longhand === "margin-top" ? " !important" : ""}`)
    editor.features.manipulation.setElementStyles(target, {[shorthand]: globalValue})
    expect(target.style.getPropertyValue(longhand)).toBe(value)
    if(untouched) expect(target.style.getPropertyValue(untouched)).toBe(globalValue)
    if(longhand === "margin-top") expect(target.style.getPropertyPriority(longhand)).toBe("important")
  })

  it("preserves all authored sides when setting a global margin shorthand", () => {
    const target = document.body.appendChild(document.createElement("aside"))
    target.setAttribute("style", "margin: 2px; margin-top: 3px; margin-right: 4px; margin-bottom: 5px; margin-left: 6px")
    editor.features.manipulation.setElementStyles(target, {margin: "8px"})
    expect(["top", "right", "bottom", "left"].map(side => target.style.getPropertyValue(`margin-${side}`)))
      .toEqual(["3px", "4px", "5px", "6px"])
  })

  it("keeps raw directional declarations across successive shorthand and unrelated edits", () => {
    const target = document.body.appendChild(document.createElement("aside"))
    target.setAttribute("style", "margin: 2px; margin-top: 3px")
    const manipulation = editor.features.manipulation
    manipulation.setElementStyles(target, {margin: "8px"})
    manipulation.setElementStyles(target, {"margin-top": "4px"})
    manipulation.setElementStyles(target, {opacity: "0.5"})
    manipulation.setElementStyles(target, {margin: "10px"})
    expect(target.style.getPropertyValue("margin-top")).toBe("4px")
    expect(target.style.getPropertyValue("margin-right")).toBe("10px")
    expect(manipulation.getStyleState(["margin"], target, false).authoredProperties).toEqual(expect.arrayContaining(["margin", "margin-top"]))
    expect(manipulation.getStyleState(["margin"], target, false).authoredProperties).not.toContain("margin-right")
  })

  it("reports raw global shorthand value and priority beside a directional override", () => {
    const target = document.body.appendChild(document.createElement("aside"))
    target.setAttribute("style", "margin: 2px !important; margin-top: 3px !important")
    const state = editor.features.manipulation.getStyleState(["margin"], target, false)
    expect(state.inline.margin).toEqual({value: "2px", priority: "important"})
    expect(state.authoredProperties).toEqual(["margin", "margin-top"])
  })

  it("parses authored priorities and case-sensitive custom property names", () => {
    const target = document.body.appendChild(document.createElement("aside"))
    target.setAttribute("style", "margin: 2px ! /* comment */ important; margin: 3px; --Theme: red; --theme: blue")
    const state = editor.features.manipulation.getStyleState(["margin", "--Theme", "--theme"], target, false)
    expect(state.inline.margin).toEqual({value: "2px", priority: "important"})
    expect(state.authoredProperties).toEqual(["margin", "--Theme", "--theme"])
    expect(state.inline["--Theme"]?.value).toBe("red")
    expect(state.inline["--theme"]?.value).toBe("blue")
  })

  it("refuses far floating disconnected targets, the document root and widget internals", () => {
    const target = document.createElement("aside")
    expect(editor.features.manipulation.setFloat(target, "far-left")).toBe(false)
    expect(target.getAttribute("style")).toBeNull()
    expect(editor.features.manipulation.setFloat(document.body, "far-right")).toBe(false)
    document.body.innerHTML = '<custom-widget><aside>private</aside></custom-widget>'
    expect(editor.features.manipulation.setFloat(document.querySelector("aside")!, "far-right")).toBe(false)
  })

  it("shares, undoes and redoes a far float without DOM artifacts", () => {
    document.body.innerHTML = '<p>before</p><blockquote title="Keep">content</blockquote><p>after</p>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    editor.features.manipulation.setFloat(document.querySelector("blockquote")!, "far-left")
    editor.doc.syncFromDOM()
    const after = editor.toHTML(true)
    expect(after).toContain("ww-float-left")
    expect(after).not.toContain("◆")
    expect(sharedDOMBody(editor.doc.doc).toString()).toContain("ww-float-left")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(after)
  })
})

describe("widget-safe validation and transfer", () => {
  const constructed = vi.fn()
  const adopted = vi.fn()
  customElements.define("manipulation-probe-widget", class extends HTMLElement {
    constructor() {
      super()
      constructed()
      this.attachShadow({mode: "open"}).textContent = "private state"
    }
    adoptedCallback() { adopted() }
  })

  function content() {
    editor.schema.extendWidgets([{tagName: "manipulation-probe-widget"}])
    document.body.innerHTML = '<p>before</p><manipulation-probe-widget></manipulation-probe-widget><p>after</p>'
    editor.features.widget.refresh()
    const widget = document.querySelector("manipulation-probe-widget")!
    const before = document.body.firstElementChild!.firstChild!
    return {widget, before}
  }

  it("validates Enter without constructing unrelated widgets or changing their identity", () => {
    const {widget, before} = content()
    const shadow = widget.shadowRoot
    $.move(before, 2)
    constructed.mockClear()
    adopted.mockClear()

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expect(constructed).not.toHaveBeenCalled()
    expect(adopted).not.toHaveBeenCalled()
    expect(document.querySelector("manipulation-probe-widget")).toBe(widget)
    expect(widget.shadowRoot).toBe(shadow)
    expect(Array.from(document.querySelectorAll("p"), p => p.textContent)).toEqual(["be", "fore", "after"])
  })

  it.each(["copy", "cut"] as const)("serializes %s without initializing a temporary widget", async operation => {
    const {widget} = content()
    $.selectElement(widget)
    const write = vi.spyOn(navigator.clipboard, "write").mockResolvedValue()
    constructed.mockClear()

    const result = editor.features.manipulation[operation]()
    expect(constructed).not.toHaveBeenCalled()
    await result

    expect(write).toHaveBeenCalledOnce()
    const item = write.mock.calls[0][0][0]
    const html = await (await item.getType("text/html")).text()
    expect(html).toContain("<manipulation-probe-widget")
    expect(html).toContain(`id="${widget.id}"`)
    expect(html).not.toContain("◆")
    expect(widget.isConnected).toBe(operation === "copy")
  })

  it("starts a node drag without constructing its serialized widget", () => {
    const {widget} = content()
    $.selectElement(widget)
    editor.features.selection.processSelection()
    const surface = editor.appendix.querySelector<HTMLElement>('[part~="node-drag-surface"]')!
    const data = new DataTransfer()
    vi.spyOn(data, "setDragImage").mockImplementation(() => {})
    constructed.mockClear()

    surface.dispatchEvent(transferEvent("dragstart", data))

    expect(data.getData("text/html")).toContain("<manipulation-probe-widget")
    expect(data.getData("text/html")).not.toContain("◆")
    expect(constructed).not.toHaveBeenCalled()
    expect(widget.isConnected).toBe(true)
  })
})

describe("insert()", () => { // deletes selection => selection = caret/gap
  it("creates a real editing target before the first printable key is committed", () => {
    const event = new KeyboardEvent("keydown", {key: "a", bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expectBodyToBe("<p></p>")
    expect($.anchor).toBe(document.body.firstElementChild)
    expect($.anchorOffset).toBe(0)
  })

  it("creates a new paragraph before printable input is committed at a trailing gap", () => {
    document.body.innerHTML = "<p>existing</p>"
    $.selectGap(document.body.firstElementChild!)
    editor.features.selection.processSelection()
    const event = new KeyboardEvent("keydown", {key: "a", bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expectBodyToBe("<p>existing</p><p></p>")
    expect($.anchor).toBe(document.body.lastElementChild)
    expect($.anchorOffset).toBe(0)
  })

  it("creates a real editing target before an IME composition starts", () => {
    document.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true, data: ""}))

    expectBodyToBe("<p></p>")
    expect($.anchor).toBe(document.body.firstElementChild)
  })

  it("splits the schema-provided initial paragraph when Enter is pressed", () => {
    const event = new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expectBodyToBe("<p></p><p></p>")
    expect($.anchor).toBe(document.body.lastElementChild)
    expect($.anchorOffset).toBe(0)
  })

  it("can repeatedly split the initial paragraph", () => {
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expectBodyToBe("<p></p><p></p><p></p>")
    expect($.anchor).toBe(document.body.lastElementChild)
    expect($.anchorOffset).toBe(0)
  })

  describe.each(["h1", "h2", "h3", "h4", "h5", "h6"])("splitting %s", tag => {
    it.each([0, 2, 5])("continues as a paragraph at offset %i", offset => {
      document.body.innerHTML = `<${tag} id="title">hello</${tag}>`
      const heading = document.body.firstElementChild!
      $.move(heading.firstChild!, offset)

      const event = new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true})
      document.dispatchEvent(event)

      expect(event.defaultPrevented).toBe(true)
      expectBodyToBe(`<${tag} id="title">${"hello".slice(0, offset)}</${tag}><p>${"hello".slice(offset)}</p>`)
      expect(document.body.firstElementChild).toBe(heading)
      expect(document.querySelector("p")!.contains($.anchor)).toBe(true)
      expect($.anchorOffset).toBe(0)
    })

    it("handles native paragraph input while preserving inline content and siblings", () => {
      document.body.innerHTML = `<blockquote><${tag}><b><i>hello</i></b><span> world</span></${tag}><p>after</p></blockquote>`
      const following = document.querySelector("p")!
      $.move(document.querySelector("i")!.firstChild!, 2)
      const event = new InputEvent("beforeinput", {
        bubbles: true, cancelable: true, inputType: "insertParagraph",
      })

      document.body.dispatchEvent(event)

      expect(event.defaultPrevented).toBe(true)
      expectBodyToBe(`<blockquote><${tag} id="he"><b><i>he</i></b></${tag}><p><b><i>llo</i></b><span> world</span></p><p>after</p></blockquote>`)
      expect(document.querySelectorAll("p")[1]).toBe(following)
      expect($.anchor).toBe(document.querySelectorAll("i")[1].firstChild)
      expect($.anchorOffset).toBe(0)
    })
  })

  it("handles insertParagraph beforeinput without a preceding key event", () => {
    const event = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "insertParagraph",
    })

    document.body.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expectBodyToBe("<p></p>")
  })

  it("inserts a line break with Alt+Enter into the initial text block", () => {
    const event = new KeyboardEvent("keydown", {key: "Enter", altKey: true, bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expectBodyToBe("<p><br><br></p>")
    expect($.anchor).toBe(document.body.firstElementChild)
    expect($.anchorOffset).toBe(1)
  })

  it("inserts a word-break opportunity with Alt+Shift+Enter", () => {
    const event = new KeyboardEvent("keydown", {
      key: "Enter", altKey: true, shiftKey: true, bubbles: true, cancelable: true,
    })

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expectBodyToBe("<p><wbr></p>")
  })

  it("inserts a Word-compatible soft line break with Shift+Enter", () => {
    document.body.innerHTML = "<p>ab</p>"
    $.move(document.querySelector("p")!.firstChild!, 1)

    const event = new KeyboardEvent("keydown", {
      key: "Enter", shiftKey: true, bubbles: true, cancelable: true,
    })
    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expectBodyToBe("<p>a<br>b</p>")
    expect($.anchor).toBe(document.querySelector("p"))
    expect($.anchorOffset).toBe(2)
  })

  it("handles native insertLineBreak input inside a non-empty paragraph", () => {
    document.body.innerHTML = "<p>ab</p>"
    $.move(document.querySelector("p")!.firstChild!, 1)
    const event = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "insertLineBreak",
    })

    document.body.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expectBodyToBe("<p>a<br>b</p>")
  })

  it.each(["key", "beforeinput"])("renders a terminal soft break from %s and reuses the final break", input => {
    document.body.innerHTML = '<p><!--keep--><b><i>Text</i></b><!--after--></p><p>Other</p>'
    const paragraph = document.querySelector("p")!
    const following = paragraph.nextElementSibling
    $.move(paragraph.querySelector("i")!.firstChild!, 4)
    const press = () => document.dispatchEvent(input === "key"
      ? new KeyboardEvent("keydown", {key: "Enter", shiftKey: true, bubbles: true, cancelable: true})
      : new InputEvent("beforeinput", {inputType: "insertLineBreak", bubbles: true, cancelable: true}))

    press()

    expectBodyToBe('<p><!--keep--><b><i>Text<br><br></i></b><!--after--></p><p>Other</p>')
    expect($.anchor).toBe(paragraph.querySelector("i"))
    expect($.anchorOffset).toBe(2)
    press()
    expect(paragraph.querySelectorAll("br")).toHaveLength(3)
    expect($.anchorOffset).toBe(3)
    expect(paragraph.nextElementSibling).toBe(following)
  })

  it.each(["after", "<span>after</span>", "<br>"])("keeps a single break before following inline content: %s", after => {
    document.body.innerHTML = `<p><b>Text</b>${after}</p>`
    $.move(document.querySelector("b")!.firstChild!, 4)

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", shiftKey: true, bubbles: true, cancelable: true}))

    expect(document.querySelectorAll("br"), document.body.innerHTML).toHaveLength(after === "<br>" ? 2 : 1)
  })

  it("preserves an atomic widget following the break in a list item", () => {
    editor.schema.extendWidgets([{tagName: "break-widget"}])
    document.body.innerHTML = "<ul><li><b>Text</b><break-widget></break-widget></li></ul>"
    const widget = document.querySelector("break-widget")!
    $.move(document.querySelector("b")!.firstChild!, 4)

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", shiftKey: true, bubbles: true, cancelable: true}))

    expect(document.querySelectorAll("br")).toHaveLength(1)
    expect(document.querySelector("break-widget")).toBe(widget)
  })

  it.each(["normal", "pre-wrap", "pre-line"])("accounts for trailing whitespace under %s when inserting a soft break", whitespace => {
    document.body.innerHTML = `<p style="white-space: ${whitespace}"><b>Text</b> \n</p>`
    $.move(document.querySelector("b")!.firstChild!, 4)

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", shiftKey: true, bubbles: true, cancelable: true}))

    expect(document.querySelectorAll("br")).toHaveLength(whitespace === "normal" ? 2 : 1)
    expect(document.querySelector("p")!.lastChild!.textContent).toBe(" \n")
  })

  it("opens the final empty line when a soft break replaces trailing text", () => {
    document.body.innerHTML = "<p>Text</p>"
    $.selectRange(document.querySelector("p")!.firstChild!, 2, document.querySelector("p")!.firstChild!, 4)

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", shiftKey: true, bubbles: true, cancelable: true}))

    expectBodyToBe("<p>Te<br><br></p>")
    expect($.anchorOffset).toBe(2)
  })

  it("synchronizes terminal breaks and restores them with undo and redo", () => {
    document.body.innerHTML = "<p>Text</p>"
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    $.move(document.querySelector("p")!.firstChild!, 4)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", shiftKey: true, bubbles: true, cancelable: true}))
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()

    expect(editor.toHTML(true)).toBe("<p>Text<br><br></p>")
    expect(editor.doc.body.toString()).toContain("Text<br></br><br></br>")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe("<p>Text</p>")
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe("<p>Text<br><br></p>")
  })

  it("does not insert a break where the schema allows only text", () => {
    document.body.innerHTML = "<select><option>ab</option></select>"
    $.move(document.querySelector("option")!.firstChild!, 1)
    const event = new KeyboardEvent("keydown", {
      key: "Enter", altKey: true, bubbles: true, cancelable: true,
    })

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expectBodyToBe("<select><option>ab</option></select>")
  })

  it("does not insert a word break where the schema allows only text", () => {
    document.body.innerHTML = "<select><option>ab</option></select>"
    $.move(document.querySelector("option")!.firstChild!, 1)

    document.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Enter", altKey: true, shiftKey: true, bubbles: true, cancelable: true,
    }))

    expectBodyToBe("<select><option>ab</option></select>")
  })

  it("does not create content for a keyboard shortcut", () => {
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "b", ctrlKey: true, bubbles: true, cancelable: true}))

    expectBodyToBe("<p></p>")
  })

  it("synchronizes native text input in the schema-provided paragraph", async () => {
    const paragraph = document.body.firstElementChild!
    const text = document.createTextNode("a")
    paragraph.append(text)
    $.move(text, 1)
    document.body.dispatchEvent(new InputEvent("input", {
      bubbles: true,
      inputType: "insertText",
      data: "a",
    }))

    expect(paragraph.tagName).toBe("P")
    expect(paragraph.textContent).toBe("a")
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(1)

    await vi.waitFor(() => {
      expect({
        dom: editor.toHTML(true),
        shared: editor.doc.body.firstChild?.toString(),
      }).toEqual({dom: "<p>a</p>", shared: "<p>a</p>"})
    }, {timeout: 5_000})
  }, 10_000)

  it("keeps replacement text in a block when the selection spans body children", () => {
    document.body.innerHTML = "<p>First</p><p>Second</p>"
    $.selectRange(document.body, 0, document.body, document.body.childNodes.length)
    const event = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      data: "Replacement",
      inputType: "insertText",
    })

    document.body.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expectBodyToBe("<p>Replacement</p>")
    expect(Array.from(document.body.childNodes).every(node => node instanceof Element)).toBe(true)
  })

  it.each(["insertText", "insertReplacementText"])("keeps a soft break when %s replaces a word across marks", inputType => {
    document.body.innerHTML = '<p>Vor<br><b>S</b><!--keep--><i>traße</i><img alt="Map">Danach</p>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    const p = document.querySelector("p")!, br = p.querySelector("br"), img = p.querySelector("img")
    $.selectRange(p.querySelector("i")!.firstChild!, 5, p.querySelector("b")!.firstChild!, 0)
    editor.doc.updateLocalSelection()
    const event = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType, data: "Weg"})
    document.body.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(p.querySelector("br") === br && p.querySelector("img") === img).toBe(true)
    expect(p.textContent).toBe("VorWegDanach")
    expect(p.querySelector("b")?.textContent).toBe("Weg")
    expect($.isEmpty && $.anchor === p.querySelector("b")!.firstChild && $.anchorOffset === 3).toBe(true)
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
    expect(document.getSelection()?.toString()).toBe("Straße")
  })

  it.each([false, true])("joins partial paragraph selections in a single undo step (backward: %s)", backwards => {
    document.body.innerHTML = '<p id="first">Charm</p><p>Delta</p><p>Keep</p>'
    const [first, second, other] = document.querySelectorAll("p")
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    if(backwards) $.selectRange(second.firstChild!, 3, first.firstChild!, 3)
    else $.selectRange(first.firstChild!, 3, second.firstChild!, 3)
    editor.doc.updateLocalSelection()
    document.body.dispatchEvent(new InputEvent("beforeinput", {
      bubbles: true, cancelable: true, inputType: "insertText", data: "X",
    }))
    editor.doc.syncFromDOM()
    const after = editor.toHTML(true)
    expect(after).toBe('<p id="first">ChaXta</p><p>Keep</p>')
    expect(first.nextSibling === other).toBe(true)
    expect(editor.doc.body.toString()).toContain("ChaXta")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
    expect($.copy().textContent).toBe("rmDel")
    expect($.isBackwards).toBe(backwards)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(after)
    expect($.isEmpty).toBe(true)
  })

  it.each(["id", "data-note", "policy"])("keeps a second paragraph with a separate %s during text replacement", kind => {
    document.body.innerHTML = "<p>Charm</p><p>Delta</p>"
    const [first, second] = document.querySelectorAll("p")
    const policy: DistributionConfig = {version: 1, scope: "individual", permissions: ["edit"], add: [], items: []}
    if(kind === "policy") writeDistributionConfig(second, policy)
    else second.setAttribute(kind, "keep")
    $.selectRange(first.firstChild!, 3, second.firstChild!, 3)
    document.body.dispatchEvent(new InputEvent("beforeinput", {
      bubbles: true, cancelable: true, inputType: "insertReplacementText", data: "X",
    }))
    expect(document.body.textContent).toBe("ChaXta")
    expect(first.isConnected && second.isConnected).toBe(true)
    expect(first.textContent).toBe("ChaX")
    expect(second.textContent).toBe("ta")
    if(kind === "policy") expect(localDistributionInstruction(second)?.config).toEqual(policy)
    else expect(second.getAttribute(kind)).toBe("keep")
  })

  it.each(["styled", "appended", "cut", "deleteContentBackward", "deleteContentForward"])(
    "keeps the original paragraph boundary during a private selection edit (%s)", command => {
      document.body.innerHTML = '<p>Keep<span style="color: red">Remove</span></p><p>After</p>'
      const [left, right] = document.querySelectorAll("p")
      writeDistributionConfig(left, {version: 1, scope: "individual", permissions: [], add: [], view: false, items: []})
      editor.doc.syncFromDOM()
      // The DOM can change again before the observer restores the trailing instruction.
      if(command === "appended") left.append("also selected")
      $.selectRange(left.querySelector("span")!.firstChild!, 0, right.firstChild!, 2)
      const typing = command === "styled" || command === "appended"
      const event = command === "cut" ? new ClipboardEvent("cut", {bubbles: true, cancelable: true, clipboardData: new DataTransfer()})
        : new InputEvent("beforeinput", {bubbles: true, cancelable: true,
          inputType: typing ? "insertText" : command, data: typing ? "X" : null})
      document.body.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect(left.textContent).toBe(typing ? "KeepX" : "Keep")
      expect(right.textContent).toBe("ter")
      expect(localDistributionInstruction(left)?.config.view).toBe(false)
      const live = new DOMParser().parseFromString(editor.toHTML(true), "text/html")
      filterLiveSessionDocument(live)
      expect(live.body.textContent).toBe("ter")
    },
  )

  it("keeps a private paragraph's instruction on its surviving prefix during text replacement", () => {
    document.body.innerHTML = "<p>Charm</p><p>Delta</p>"
    const [first, second] = document.querySelectorAll("p")
    const policy: DistributionConfig = {version: 1, scope: "individual", view: false, permissions: [], add: [], items: []}
    writeDistributionConfig(first, policy)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    $.selectRange(first.firstChild!, 3, second.firstChild!, 3)
    document.body.dispatchEvent(new InputEvent("beforeinput", {
      bubbles: true, cancelable: true, inputType: "insertText", data: "X",
    }))
    editor.doc.syncFromDOM()
    expect(first.textContent).toBe("ChaX")
    expect(second.textContent).toBe("ta")
    expect(localDistributionInstruction(first)?.config).toEqual(policy)
    expect(localDistributionInstruction(second)).toBeUndefined()
    const checkLive = (expected: string) => {
      const copy = new DOMParser().parseFromString(editor.toHTML(true), "text/html")
      expect(filterLiveSessionDocument(copy)).toBe(true)
      expect(copy.body.textContent).toBe(expected)
      const root = document.createElement("main")
      const ydoc = new Y.Doc()
      Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(editor.doc.doc))
      const peer = new SharedDOMDoc(undefined, undefined, [], ["◆"], {root, ydoc})
      try {
        expect(localDistributionInstruction(root.firstElementChild!)?.config).toEqual(policy)
        expect(root.lastElementChild?.textContent).toBe(expected)
      }
      finally { peer.destroy() }
    }
    checkLive("ta")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
    checkLive("Delta")
    editor.doc.redo()
    checkLive("ta")
  })

  it.each([false, true])("replaces a heading selected up to the next block boundary (backward: %s)", backwards => {
    document.body.innerHTML = '<section><h2 id="title">Old <em>heading</em></h2><!--keep-->\n<p><strong>Following</strong></p></section>'
    const heading = document.querySelector("h2")!
    const start = heading.firstChild!
    const end = document.querySelector("strong")!.firstChild!
    if(backwards) $.selectRange(end, 0, start, 0)
    else $.selectRange(start, 0, end, 0)
    const event = new InputEvent("beforeinput", {
      bubbles: true, cancelable: true, inputType: "insertText", data: "New heading",
    })

    document.body.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(document.querySelector("h2")).toBe(heading)
    expect(heading.textContent).toBe("New heading")
    expect(heading.nextSibling?.nodeValue).toBe("keep")
    expect(heading.nextElementSibling?.outerHTML).toBe("<p><strong>Following</strong></p>")
    expect(heading.contains($.anchor)).toBe(true)
    expect($.isEmpty).toBe(true)
  })

  it("keeps structured replacement when a heading selection includes following text", () => {
    document.body.innerHTML = "<h2>Old heading</h2><p>Following text</p>"
    $.selectRange(document.querySelector("h2")!.firstChild!, 0, document.querySelector("p")!.firstChild!, 10)
    const event = new InputEvent("beforeinput", {
      bubbles: true, cancelable: true, inputType: "insertText", data: "New text",
    })

    document.body.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(document.querySelector("h2")?.textContent).toBe("")
    expect(document.body.textContent).toBe("New texttext")
  })

  it("inserts HTML through its action handler", () => {
    editor.features.manipulation.actions.insert({type: "insert", html: "<p></p>"})
    expect(Array.from(document.body.children, element => element.localName)).toEqual(["p"])
    expectNoFloat(document.body.firstElementChild as HTMLElement)
  })
  it("sanitizes arbitrary HTML while preserving safe inline styles", () => {
    const activeContent = "script, style, link[rel~='stylesheet']"
    const existingActiveContent = Array.from(document.querySelectorAll(activeContent))
    editor.features.manipulation.actions.insert({
      type: "insert",
      html: '<style>body { display: none }</style><link rel="stylesheet"><dialog><p style="color: red" onclick="evil()">Safe<script>while(true) {}</script></p></dialog>',
    })

    expect(Array.from(document.body.children, element => element.localName)).toEqual(["p"])
    expect(document.body.firstElementChild?.textContent).toBe("Safe")
    expect((document.body.firstElementChild as HTMLElement).style.color).toBe("red")
    expectNoFloat(document.body.firstElementChild as HTMLElement)
    expect(Array.from(document.querySelectorAll(activeContent))).toEqual(existingActiveContent)
  })
  it("schema-corrects arbitrary HTML before insertion", () => {
    const correct = vi.spyOn(editor.schema, "checkAndCorrect")

    editor.features.manipulation.actions.insert({type: "insert", html: "<ul><p>Item</p></ul>"})

    expect(correct).toHaveBeenCalledWith(expect.any(HTMLBodyElement), true)
    expect(document.querySelector("ul")?.firstElementChild?.localName).toBe("li")
  })
  it.each([false, true])("unwraps inserted heading groups while preserving their content (transfer=%s)", transfer => {
    const {fragment} = editor.parseHTMLFragment('<hgroup><p>Before</p><h2>Title</h2><hgroup><p>Nested</p></hgroup><!-- keep --><test-widget><hgroup><h3>Widget</h3></hgroup></test-widget></hgroup>', transfer)
    expect(fragment.querySelector("hgroup")).toBeNull()
    expect(Array.from(fragment.children).map(element => element.localName)).toEqual(["p", "h2", "p", "test-widget"])
    expect(fragment.textContent).toBe("BeforeTitleNestedWidget")
    expect(fragment.childNodes[3].nodeType).toBe(Node.COMMENT_NODE)
    expect(fragment.childNodes[3].textContent).toBe(" keep ")
    expect(fragment.querySelector("test-widget")?.innerHTML).toBe("<h3>Widget</h3>")
  })
  it("preserves absent contenteditable when HTML is inserted through its action handler", async () => {
    editor.features.manipulation.actions.insert({
      type: "insert",
      html: "<blockquote><webwriter-demo></webwriter-demo></blockquote>",
    })

    await new Promise(resolve => setTimeout(resolve, 0))
    expect(document.querySelector("webwriter-demo")).not.toHaveAttribute("contenteditable")
    expect(Array.from(document.body.children, element => element.localName)).toEqual(["blockquote"])
    expect(document.querySelector("blockquote > webwriter-demo")).not.toBeNull()
    expectNoFloat(document.querySelector("blockquote")!)
  })
  it("preserves authored contenteditable through inserted widget undo and redo", async () => {
    editor.features.manipulation.actions.insert({
      type: "insert",
      html: '<webwriter-demo contenteditable="false"></webwriter-demo>',
    })
    await new Promise(resolve => setTimeout(resolve, 0))
    editor.doc.syncFromDOM()
    const insertedHTML = editor.toHTML(true)
    editor.doc.undo()
    expect(document.querySelector("webwriter-demo")).toBeNull()
    editor.doc.redo()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(document.querySelector("webwriter-demo")).toHaveAttribute("contenteditable", "false")
    expect(editor.toHTML(true)).toBe(insertedHTML)
  })
  it("capture-selects a directly inserted widget", () => {
    editor.features.manipulation.actions.insert({
      type: "insert",
      html: "<webwriter-demo></webwriter-demo>",
    })

    const widget = document.querySelector("webwriter-demo")!
    expect(document.getSelection()!.isCollapsed).toBe(true)
    expect(editor.features.selection.captureSelectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected") && hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(Array.from(document.body.children, element => element.localName)).toEqual(["webwriter-demo"])
    expectNoFloat(widget as HTMLElement)
  })
  it.each(["node", "HTML"] as const)("replaces a capture-selected widget through %s insertion", kind => {
    document.body.innerHTML = "<p>before</p><opaque-widget><span>Authored fallback</span></opaque-widget><p>after</p>"
    const widget = document.querySelector("opaque-widget")!
    widget.attachShadow({mode: "open"}).innerHTML = "<span>Rendered label</span>"
    editor.features.selection.captureElement(widget)
    expect(document.getSelection()?.isCollapsed).toBe(true)

    if(kind === "node") editor.features.manipulation.insert(document.createElement("replacement-widget"))
    else editor.features.manipulation.insertHTML("<replacement-widget></replacement-widget>")

    expect(widget.isConnected).toBe(false)
    expectBodyToBe("<p>before</p><replacement-widget></replacement-widget><p>after</p>")
    expect(editor.features.selection.captureSelectedElement?.localName).toBe("replacement-widget")
  })
  it("replaces a capture-selected inline widget without changing surrounding text", () => {
    editor.schema.extendWidgets([{tagName: "opaque-widget", editingConfig: {inline: true, group: "phrasing"}}])
    document.body.innerHTML = "<p>before<opaque-widget>fallback</opaque-widget>after</p>"
    const widget = document.querySelector("opaque-widget")!
    editor.features.selection.captureElement(widget)

    editor.features.manipulation.insertHTML("<em>new</em>")

    expect(widget.isConnected).toBe(false)
    expectBodyToBe("<p>before<em>new</em>after</p>")
  })
  it.each(["empty paragraph", "gap", "block split", "inline", "HTML", "paste"])("capture-selects a contentful widget inserted through %s", async context => {
    editor.schema.extendWidgets([{
      tagName: "webwriter-demo",
      editingConfig: {content: "flow*", ...(context === "inline" ? {inline: true, group: "phrasing"} : {})},
    }])
    if(context === "gap") {
      document.body.innerHTML = "<section><p>before</p><!--keep--><p>after</p></section>"
      $.selectGap(document.querySelector("p")!)
    }
    else if(context === "block split" || context === "inline") {
      document.body.innerHTML = "<p>before after</p>"
      $.move(document.querySelector("p")!.firstChild!, 6)
    }
    if(context === "HTML") editor.features.manipulation.actions.insert({type: "insert", html: "<webwriter-demo><p>inside</p></webwriter-demo>"})
    else if(context === "paste") {
      await navigator.clipboard.write([new ClipboardItem({"text/html": "<webwriter-demo><p>inside</p></webwriter-demo>"})])
      await editor.features.manipulation.paste()
    }
    else editor.features.manipulation.insert(document.createElement("webwriter-demo"))

    const widget = document.querySelector("webwriter-demo")!
    expect(editor.features.selection.captureSelectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected") && hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(editor.features.selection.isCaptureSelection).toBe(true)
    expect(editor.toHTML(true)).not.toContain("◆")
  })
  it("edits and formats a paragraph inside a contentful widget with undo and redo", () => {
    editor.schema.extendWidgets([{tagName: "webwriter-demo", editingConfig: {content: "flow*"}}])
    document.body.innerHTML = '<webwriter-demo><!--keep--><div><p>hello</p></div></webwriter-demo>'
    const widget = document.querySelector("webwriter-demo")!
    widget.attachShadow({mode: "open"}).append(document.createElement("slot"))
    const paragraph = document.querySelector("p")!
    $.move(paragraph.firstChild!, 2)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()

    const input = new KeyboardEvent("keydown", {bubbles: true, composed: true, cancelable: true, key: "Enter"})
    paragraph.dispatchEvent(input)
    expect(input.defaultPrevented).toBe(true)
    expectBodyToBe(`<webwriter-demo id="${widget.id}"><!--keep--><div><p>he</p><p>llo</p></div></webwriter-demo>`)
    expect(editor.features.manipulation.setBlockStyle({"text-align": "center"})).toBe(1)
    editor.doc.syncFromDOM()
    expect(widget.querySelectorAll("p")[1]).toHaveStyle({textAlign: "center"})
    expect(editor.features.selection.isCaptureSelection).toBe(false)

    editor.doc.undo()
    expectBodyToBe(`<webwriter-demo id="${widget.id}"><!--keep--><div><p>hello</p></div></webwriter-demo>`)
    editor.doc.redo()
    expect(document.querySelectorAll("p")).toHaveLength(2)
    expect(document.querySelectorAll("p")[1]).toHaveStyle({textAlign: "center"})
    expect(editor.toHTML(true)).toContain("<!--keep-->")
  })
  it.each(["empty paragraph", "gap", "inline"])("capture-selects a widget inserted into an %s through the node API", context => {
    editor.schema.extendWidgets([{tagName: "webwriter-demo", editingConfig: context === "inline" ? {inline: true, group: "phrasing"} : {}}])
    if(context === "gap") {
      document.body.innerHTML = "<section><p>before</p><!--keep--><p>after</p></section>"
      $.selectGap(document.querySelector("p")!)
    }
    const widget = document.createElement("webwriter-demo")

    editor.features.manipulation.insert(widget)

    expect(document.getSelection()!.isCollapsed).toBe(true)
    expect(editor.features.selection.captureSelectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected") && hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(editor.toHTML(true)).not.toContain("◆")
  })
  it.each(["open", "closed"] as const)("inserts a widget without selecting its %s shadow content", mode => {
    editor.schema.extendWidgets([{tagName: "webwriter-demo"}])
    document.body.innerHTML = "<blockquote><p>before</p><!--keep--><p>after</p></blockquote>"
    $.selectGap(document.querySelector("p")!)
    const widget = document.createElement("webwriter-demo")
    const shadow = widget.attachShadow({mode})
    shadow.innerHTML = '<span>Private label</span><div contenteditable="true">Editable text</div>'

    editor.features.manipulation.insert(widget)
    editor.features.selection.processSelection()

    const selection = document.getSelection()!
    expect(selection.isCollapsed).toBe(true)
    expect(selection.anchorNode).toBe(widget.parentNode)
    expect(selection.toString()).toBe("")
    expect(editor.features.selection.captureSelectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected") && hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(editor.toHTML(true)).toBe(`<blockquote><p>before</p><webwriter-demo id="${widget.id}"></webwriter-demo><!--keep--><p>after</p></blockquote>`)

    const editable = shadow.querySelector<HTMLElement>("div")!
    editable.focus()
    selection.setBaseAndExtent(editable.firstChild!, 1, editable.firstChild!, 5)
    editable.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true}))
    editor.features.selection.processSelection()
    editor.features.selection.captureElement(widget, {preserveNativeSelection: true})
    expect(selection.anchorNode).toBe(editable.firstChild)
    expect(selection.anchorOffset).toBe(1)
    expect(selection.focusOffset).toBe(5)
    expect(editor.features.selection.captureSelectedElement).toBe(widget)
  })
  it("capture-selects an inline widget inserted through its action handler", () => {
    editor.schema.extendWidgets([{tagName: "webwriter-demo", editingConfig: {inline: true, group: "phrasing"}}])
    document.body.innerHTML = "<p>before after</p>"
    $.move(document.querySelector("p")!.firstChild!, 6)

    editor.features.manipulation.actions.insert({type: "insert", html: "<webwriter-demo></webwriter-demo>"})

    const widget = document.querySelector("webwriter-demo")!
    expect(editor.features.selection.captureSelectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected") && hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expectNoFloat(document.querySelector("webwriter-demo") as HTMLElement)
  })
  it.each([0, 6, 12])("places an atomic widget beside a paragraph at text offset %i", offset => {
    editor.schema.extendWidgets([{tagName: "webwriter-demo"}])
    document.body.innerHTML = "<p>before after</p>"
    const text = document.querySelector("p")!.firstChild!
    $.move(text, offset)

    editor.features.manipulation.actions.insert({
      type: "insert",
      html: "<webwriter-demo></webwriter-demo>",
    })

    expectNoFloat(document.querySelector("webwriter-demo") as HTMLElement)
    const widget = document.querySelector("webwriter-demo")!
    const paragraphs = Array.from(document.querySelectorAll("p"))
    if(offset === 0) {
      expect(widget.nextElementSibling).toBe(paragraphs[0])
      expect(paragraphs[0].textContent).toBe("before after")
    }
    else if(offset === 12) {
      expect(widget.previousElementSibling).toBe(paragraphs[0])
      expect(paragraphs[0].textContent).toBe("before after")
    }
    else {
      expect(paragraphs.map(paragraph => paragraph.textContent)).toEqual(["before", " after"])
      expect(widget.previousElementSibling).toBe(paragraphs[0])
      expect(widget.nextElementSibling).toBe(paragraphs[1])
    }
    expect(document.getSelection()!.isCollapsed).toBe(true)
    expect(editor.features.selection.captureSelectedElement).toBe(widget)
  })

  it("can insert <p> at document start", () => {
    const p = document.createElement("p")
    $.selectGap(document.body.firstElementChild!, "before")
    editor.features.manipulation.insert(p)
    expect(document.body.firstElementChild).toBe(p)
  })
  it("inserts a node at a gap between elements", () => {
    document.body.innerHTML = "<p>a</p><p>b</p>"
    $.selectGap(document.body.firstElementChild!)
    editor.features.manipulation.insert(document.createElement("hr"))
    expectBodyToBe("<p>a</p><hr><p>b</p>")
  })
  it("inserts a schema-conformant default element at a gap", () => {
    document.body.innerHTML = "<p>a</p><p>b</p>"
    $.selectGap(document.body.firstElementChild!)

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expectBodyToBe("<p>a</p><p></p><p>b</p>")
  })
  it("materializes a normal gap between list items on Enter", () => {
    document.body.innerHTML = "<ul><li>a</li><li>b</li></ul>"
    $.selectGap(document.querySelector("li")!)

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expectBodyToBe("<ul><li>a</li><li></li><li>b</li></ul>")
    expect($.anchor).toBe(document.querySelectorAll("li")[1])
    expect($.anchorOffset).toBe(0)
  })
  it("replaces the selected element", () => {
    document.body.innerHTML = "<p>old</p>"
    $.selectElement(document.body.firstElementChild!)
    const p = document.createElement("p")
    p.textContent = "new"
    editor.features.manipulation.insert(p)
    expectBodyToBe("<p>new</p>")
  })
  it("splits the containing block when called without a node", () => {
    document.body.innerHTML = "<p>hello world</p>"
    $.move(document.body.firstElementChild!.firstChild!, 5)
    editor.features.manipulation.insert()
    expectBodyToBe("<p>hello</p><p> world</p>")
  })
  it.each(["command", "key", "beforeinput"])("keeps attribution only on the first split block with %s and supports undo and redo", input => {
    document.body.innerHTML = '<!--keep--><p class="authored" data-other="keep">abcdef</p><blockquote>Untouched</blockquote>'
    const paragraph = document.querySelector("p")!, aside = document.querySelector("blockquote")!
    for(const [key, name] of Object.entries(attributionAttributes)) paragraph.setAttribute(name, key === "license" ? "CC-BY-4.0" : key)
    $.move(paragraph.firstChild!, 3)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = cloneWithoutEditorMarkers(document.body, true).innerHTML
    if(input === "command") editor.features.manipulation.insert()
    else {
      const event = input === "key" ? new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true})
        : new InputEvent("beforeinput", {inputType: "insertParagraph", bubbles: true, cancelable: true})
      paragraph.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }
    const verify = () => {
      const [left, right] = document.querySelectorAll("p")
      expect([left.textContent, right.textContent]).toEqual(["abc", "def"])
      for(const name of Object.values(attributionAttributes)) {
        expect(left.hasAttribute(name)).toBe(true)
        expect(right.hasAttribute(name)).toBe(false)
      }
      expect(right.getAttribute("data-other")).toBe("keep")
      expect(right.classList.contains("authored")).toBe(true)
      expect(document.body.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
    }
    verify()
    expect(document.querySelector("blockquote")).toBe(aside)
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expectBodyToBe(original)
    editor.doc.redo()
    verify()
  })

  it.each([0, 6])("does not copy attribution when splitting at offset %i", offset => {
    document.body.innerHTML = '<p data-ww-license="MIT" data-ww-attribution-name="Ada">abcdef</p>'
    $.move(document.querySelector("p")!.firstChild!, offset)
    editor.features.manipulation.insert()
    const [left, right] = document.querySelectorAll("p")
    expect(left.getAttribute(attributionAttributes.license)).toBe("MIT")
    expect(right.hasAttribute(attributionAttributes.license)).toBe(false)
    expect(right.hasAttribute(attributionAttributes.name)).toBe(false)
    expect([left.textContent, right.textContent]).toEqual(["abcdef".slice(0, offset), "abcdef".slice(offset)])
  })

  it("keeps only the first top-level attribution when splitting ancestors", () => {
    editor.schema.extendWidgets([{tagName: "custom-widget"}])
    document.body.innerHTML = '<blockquote data-ww-license="MIT"><p data-ww-license="CC0-1.0"><b data-ww-attribution-name="Inline">abcd</b></p><custom-widget data-ww-license="BSD-3-Clause">Original widget</custom-widget></blockquote>'
    editor.doc.syncFromDOM()
    const widget = document.querySelector("custom-widget")!
    $.move(document.querySelector("b")!.firstChild!, 2)
    editor.features.manipulation.insert(undefined, 1)
    const [left, right] = document.querySelectorAll("blockquote")
    expect(left.getAttribute(attributionAttributes.license)).toBe("MIT")
    expect(left.querySelector("p")!.hasAttribute(attributionAttributes.license)).toBe(false)
    expect(left.querySelector("b")!.hasAttribute(attributionAttributes.name)).toBe(false)
    expect(right.hasAttribute(attributionAttributes.license)).toBe(false)
    expect(right.querySelector("p")!.hasAttribute(attributionAttributes.license)).toBe(false)
    expect(right.querySelector("b")!.hasAttribute(attributionAttributes.name)).toBe(false)
    expect(right.querySelector("custom-widget")).toBe(widget)
    expect(widget.hasAttribute(attributionAttributes.license)).toBe(false)
  })

  it.each(["block", "widget", "clipboard"])("does not duplicate attribution when inserting a %s into a block", kind => {
    document.body.innerHTML = '<p data-ww-license="MIT" data-ww-attribution-contact="mailto:author@example.com" class="authored"><em>abcd</em></p>'
    $.move(document.querySelector("em")!.firstChild!, 2)
    if(kind === "clipboard") editor.features.manipulation.insertHTML('<hr><p data-ww-license="CC0-1.0">Pasted</p>')
    else editor.features.manipulation.insert(document.createElement(kind === "widget" ? "custom-widget" : "hr"))
    const paragraphs = Array.from(document.querySelectorAll("p"))
    expect(paragraphs[0].getAttribute(attributionAttributes.license)).toBe("MIT")
    const right = paragraphs.at(-1)!
    expect(right.textContent).toBe("cd")
    expect(right.classList.contains("authored")).toBe(true)
    for(const name of Object.values(attributionAttributes)) expect(right.hasAttribute(name)).toBe(false)
    if(kind === "clipboard") expect(paragraphs[1].getAttribute(attributionAttributes.license)).toBe("CC0-1.0")
  })

  it("uses the primary modifier to split the parent", () => {
    document.body.innerHTML = "<blockquote><p>ab</p><p>tail</p></blockquote>"
    $.move(document.querySelector("p")!.firstChild!, 1)

    document.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Enter", ctrlKey: true, metaKey: true, bubbles: true, cancelable: true,
    }))

    expectBodyToBe("<blockquote><p>a</p></blockquote><blockquote><p>b</p><p>tail</p></blockquote>")
  })
  it("falls back to splitting the element when its parent cannot be split validly", () => {
    document.body.innerHTML = "<details><summary>Heading</summary><p>ab</p></details>"
    $.move(document.querySelector("p")!.firstChild!, 1)

    document.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Enter", ctrlKey: true, metaKey: true, bubbles: true, cancelable: true,
    }))

    expectBodyToBe("<details><summary>Heading</summary><p>a</p><p>b</p></details>")
  })
  it("validates a block split without cloning unrelated document siblings", () => {
    document.body.innerHTML = `<blockquote><p>ab</p><p>tail</p></blockquote><blockquote>${"<span>unrelated</span>".repeat(100)}</blockquote>`
    const section = document.querySelector("blockquote")!
    $.move(document.querySelector("blockquote p")!.firstChild!, 1)
    const importNode = vi.spyOn(getInertDocument(section), "importNode")

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expect(importNode).toHaveBeenNthCalledWith(1, section, false)
    expect(importNode).toHaveBeenNthCalledWith(2, section.querySelector("p")!, true)
    expectBodyToBe(`<blockquote><p>a</p><p>b</p><p>tail</p></blockquote><blockquote>${"<span>unrelated</span>".repeat(100)}</blockquote>`)
  })
  it("validates direct body splits without cloning unrelated sibling subtrees", () => {
    document.body.innerHTML = `<p>ab</p>${"<blockquote><span>unrelated</span></blockquote>".repeat(100)}`
    const body = document.body
    const unrelated = document.querySelector("blockquote")!
    $.move(document.querySelector("p")!.firstChild!, 1)
    const importNode = vi.spyOn(getInertDocument(body), "importNode")

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expect(importNode).toHaveBeenNthCalledWith(1, body, false)
    expect(importNode).toHaveBeenNthCalledWith(2, document.querySelector("p")!, true)
    expect(document.querySelector("p")!.textContent).toBe("a")
    expect(document.querySelectorAll("p").item(1).textContent).toBe("b")
    expect(document.querySelectorAll("blockquote")).toHaveLength(100)
  })
  it("uses full range context when splitting a selection across paragraphs", () => {
    document.body.innerHTML = "<blockquote><p>first</p><p>second</p><p>third</p></blockquote><blockquote>keep</blockquote>"
    const section = document.querySelector("blockquote")!
    const aside = document.querySelectorAll("blockquote")[1]
    const paragraphs = section.querySelectorAll("p")
    $.selectRange(paragraphs[0].firstChild!, 1, paragraphs[1].firstChild!, 2)
    const importNode = vi.spyOn(getInertDocument(document.body), "importNode")

    editor.features.manipulation.insert()

    expect(importNode).toHaveBeenCalledWith(document.body, true)
    expect(Array.from(section.children).map(element => element.textContent)).toEqual(["first", "second", "third"])
    expect(document.querySelector("blockquote")).toBe(section)
    expect(document.querySelectorAll("blockquote")[1]).toBe(aside)
    $.move(paragraphs[0].firstChild!, 0)
  })
  it("uses full root context for selector rules and rejects an invalid split", () => {
    editor.schema.extend({body: {content: {selector: "p", min: 1, max: 3}}})
    document.body.innerHTML = `<p>ab</p><p>second</p><p>third</p>`
    const body = document.body
    $.move(document.querySelector("p")!.firstChild!, 1)
    const importNode = vi.spyOn(getInertDocument(body), "importNode")

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expect(importNode).toHaveBeenCalledWith(body, true)
    expect(document.querySelectorAll("p")).toHaveLength(3)
    expect(document.querySelector("p")!.textContent).toBe("ab")
  })
  it("keeps nested selector context when validating a split", () => {
    editor.schema.extend({p: {content: {selector: ":is(body>p:first-child>b)", min: 0, max: Infinity}}})
    document.body.innerHTML = "<p><b>ab</b></p>"
    const body = document.body
    $.move(document.querySelector("b")!.firstChild!, 1)
    const importNode = vi.spyOn(getInertDocument(body), "importNode")

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expect(importNode).toHaveBeenCalledWith(body, true)
    expect(document.querySelector("b")!.textContent).toBe("ab")
    expect(document.querySelectorAll("p")).toHaveLength(1)
  })
  it("continues a heading group with a paragraph when splitting its heading", () => {
    document.body.innerHTML = "<hgroup><h1>ab</h1></hgroup>"
    $.move(document.querySelector("h1")!.firstChild!, 1)
    const event = new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expectBodyToBe('<hgroup><h1 id="a">a</h1><p>b</p></hgroup>')
  })
  it("splits nested marks with their containing block", () => {
    document.body.innerHTML = "<p><b><i>hello</i></b> world</p>"
    $.move(document.querySelector("i")!.firstChild!, 2)
    editor.features.manipulation.insert()
    expectBodyToBe("<p><b><i>he</i></b></p><p><b><i>llo</i></b> world</p>")
    expect($.anchor).toBe(document.querySelectorAll("i")[1].firstChild)
    expect($.anchorOffset).toBe(0)
  })
  it("does not leave empty mark wrappers when splitting at a mark boundary", () => {
    document.body.innerHTML = "<p><b>hello</b></p>"
    $.move(document.querySelector("b")!.firstChild!, 0)
    editor.features.manipulation.insert()
    expectBodyToBe("<p></p><p><b>hello</b></p>")
  })
  it("splits at the start of a block, leaving an empty block", () => {
    document.body.innerHTML = "<p>hello world</p>"
    $.move(document.body.firstElementChild!.firstChild!, 0)
    editor.features.manipulation.insert()
    expectBodyToBe("<p></p><p>hello world</p>")
  })
  it("continues a heading with a paragraph even when not strict", () => {
    document.body.innerHTML = "<h1>hello</h1>"
    $.move(document.body.firstElementChild!.firstChild!, 2)
    editor.features.manipulation.insert()
    expectBodyToBe('<h1 id="he">he</h1><p>llo</p>')
  })
  it("splits an inseperable element into a default node when strict", () => {
    document.body.innerHTML = "<h1>hello</h1>"
    $.move(document.body.firstElementChild!.firstChild!, 2)
    editor.features.manipulation.insert(undefined, 0, true)
    expectBodyToBe('<h1 id="he">he</h1><p>llo</p>')
  })/*
  it("can laxly insert invalid content", () => {
    document.body.innerHTML = "<p>hello world</p>"
    $.move(document.body.firstElementChild?.firstChild!, 2)
    const p = document.createElement("p")
    p.textContent = "test"
    editor.features.manipulation.insert(p)
    expectBodyToBe("<p>he<p>test< /p>llo world</p>")
  })/*
  it("can insert conformantly with split+insert", () => {
    editor.replaceContent("<p>hello world</p>")
    $.move(document.body.firstElementChild?.firstChild!, 2)
    const p = document.createElement("p")
    p.textContent = "test"
    editor.features.manipulation.insert(p, true)
    expectBodyToBe("<p>he</p><p>test</p><p>llo world</p>")
  })*/
})

describe("heading groups", () => {
  it("keeps heading group levels on a board", () => {
    try {
      document.body.innerHTML = '<section class="ww-board-column"><hgroup><h2>Title</h2><p>Deck</p></hgroup></section>'
      const heading = document.querySelector("h2")!
      $.move(heading.firstChild!)
      document.body.classList.add("ww-board")
      editor.features.manipulation.setHeadingGroupLevel("h3")
      expect(document.querySelector("hgroup > h2")).toBe(heading)
    }
    finally { document.body.classList.remove("ww-board") }
  })

  it("reports and changes the direct heading while preserving attributes and irregular children", () => {
    document.body.innerHTML = '<hgroup data-origin="remote"><p>Eyebrow</p><h2 id="title"><em>Title</em></h2><x-note></x-note><p>Deck</p></hgroup>'
    $.move(document.querySelector("em")!.firstChild!, 2)

    expect(editor.features.manipulation.getHeadingGroupState()).toEqual({
      heading: "h2", beforeCount: 1, afterCount: 1,
    })
    editor.features.manipulation.setHeadingGroupLevel("h3")

    expectBodyToBe('<hgroup data-origin="remote"><p>Eyebrow</p><h3 id="title"><em>Title</em></h3><x-note></x-note><p>Deck</p></hgroup>')
    expect($.anchor).toBe(document.querySelector("em")!.firstChild)
    expect($.anchorOffset).toBe(2)
  })

  it("keeps a caret in the heading's own text when changing its level", () => {
    document.body.innerHTML = "<hgroup><h2>Heading</h2><p>Deck</p></hgroup>"
    const text = document.querySelector("h2")!.firstChild!
    $.move(text, 5)
    // Moving the children collapses live ranges inside them to the old heading.
    const append = Element.prototype.append
    vi.spyOn(Element.prototype, "append").mockImplementation(function(this: Element, ...nodes) {
      const selection = document.getSelection()!
      const collapses = nodes.some(node => node instanceof Node && node.contains(selection.anchorNode))
      const parent = selection.anchorNode?.parentNode
      append.apply(this, nodes)
      if(collapses && parent) selection.setPosition(parent, 0)
    })
    editor.features.manipulation.setHeadingGroupLevel("h3")
    vi.mocked(Element.prototype.append).mockRestore()
    expect(document.querySelector("h3")!.firstChild).toBe(text)
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(5)
  })

  it("adds supporting paragraphs on either side without rebuilding unrelated content", () => {
    document.body.innerHTML = "<hgroup><x-note></x-note><h1>Title</h1><p>Deck</p><x-widget></x-widget></hgroup>"
    $.selectElement(document.querySelector("hgroup")!)

    editor.features.manipulation.addHeadingGroupText("before")
    expect($.anchor).toBe(document.querySelector("hgroup > p:first-of-type"))

    editor.features.manipulation.addHeadingGroupText("after")

    expectBodyToBe('<hgroup><x-note></x-note><p></p><h1 id="title">Title</h1><p>Deck</p><p></p><x-widget></x-widget></hgroup>')
    expect(editor.features.manipulation.getHeadingGroupState()).toEqual({
      heading: "h1", beforeCount: 1, afterCount: 2,
    })
  })

  it("repairs only the missing heading when an irregular group has none", () => {
    document.body.innerHTML = "<hgroup><p>Supporting text</p><custom-title></custom-title></hgroup>"
    $.selectElement(document.querySelector("hgroup")!)

    expect(editor.features.manipulation.getHeadingGroupState()).toEqual({
      heading: null, beforeCount: 0, afterCount: 1,
    })
    editor.features.manipulation.setHeadingGroupLevel("h4")

    expectBodyToBe('<hgroup><h4 id="heading"></h4><p>Supporting text</p><custom-title></custom-title></hgroup>')
  })
})

describe("figures", () => {
  it.each([false, true])("preserves the caption as prose only when moving the last figure content (copy: %s)", copy => {
    document.body.innerHTML = '<figure><p>Move me</p><figcaption>Keep</figcaption></figure><p id="target">Destination</p>'
    const figure = document.querySelector("figure")!, source = figure.querySelector("p")!, target = document.querySelector("#target")!
    const data = new DataTransfer()
    vi.spyOn(DataTransfer.prototype, "setDragImage").mockImplementation(() => {})
    $.selectRange(figure, 0, figure, 1)
    editor.features.manipulation.startNodeDrag(transferEvent("dragstart", data) as DragEvent, source)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: target.firstChild!, offset: 3})
    target.dispatchEvent(transferEvent("drop", data, {ctrlKey: copy}))
    if(copy) {
      expect(source.parentElement).toBe(figure)
      expect(figure.querySelector("figcaption")?.textContent).toBe("Keep")
    }
    else {
      expect(document.querySelector("figure, figcaption")).toBeNull()
      expect(document.querySelector("p")?.textContent).toBe("Keep")
      expect(source.isConnected).toBe(false)
    }
    expect(target.textContent).toBe("DesMove metination")
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["", " \n<!--keep-->", "<figcaption>Only caption</figcaption>"])("does not add or style captions on a figure without content: %s", html => {
    document.body.innerHTML = `<figure>${html}</figure>`
    const figure = document.querySelector("figure")!
    $.selectElement(figure)
    const original = editor.toHTML(true)
    expect(editor.features.manipulation.addFigureCaption("before")).toBe(false)
    expect(editor.features.manipulation.setCaption("below", "center")).toBe(false)
    expect(editor.toHTML(true)).toBe(original)
  })

  it("does not caption an orphan caption or insert one outside a populated figure", () => {
    document.body.innerHTML = '<figcaption>Orphan</figcaption><p>Outside</p>'
    $.selectElement(document.querySelector("figcaption")!)
    expect(editor.features.manipulation.setCaption("below")).toBe(false)
    $.move(document.querySelector("p")!.firstChild!, 3)
    const original = editor.toHTML(true)
    editor.features.manipulation.insert(document.createElement("figcaption"))
    const figure = document.createElement("figure")
    figure.innerHTML = '<figcaption>Only caption</figcaption>'
    editor.features.manipulation.insert(figure)
    expect(editor.toHTML(true)).toBe(original)
  })

  it("converts the surviving caption to prose when the last figure content is deleted, with undo and redo", () => {
    document.body.innerHTML = '<figure id="original"><!--keep--><picture><img src="photo.png"></picture><figcaption lang="de"><em>Caption</em><!--caption comment--></figcaption></figure><p>Outside</p>'
    const figure = document.querySelector("figure")!, caption = document.querySelector("figcaption")!
    const mark = caption.firstChild!, outside = document.querySelector("p")!
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    $.selectRange(figure, 1, figure, 2)
    editor.features.manipulation.delete()
    expect(document.querySelector("figure, figcaption")).toBeNull()
    const paragraph = document.querySelector("p")!
    expect(paragraph.firstChild).toBe(mark)
    expect(paragraph).toHaveAttribute("lang", "de")
    expect(paragraph).toHaveAttribute("id", "original")
    expect(paragraph.innerHTML).toBe('<em>Caption</em><!--caption comment-->')
    expect(document.body.lastElementChild).toBe(outside)
    editor.doc.syncFromDOM()
    const changed = editor.toHTML(true)
    editor.doc.undo()
    expect(document.querySelector("figure > picture + figcaption")?.textContent).toBe("Caption")
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(changed)
  })

  it("adds a caption at either valid edge while preserving irregular authored children", () => {
    document.body.innerHTML = '<figure data-origin="remote"><x-media></x-media><img src="photo.png"><p>Notes</p></figure>'
    const figure = document.querySelector("figure")!
    $.selectElement(document.querySelector("img")!)

    expect(editor.features.manipulation.getFigureState()).toEqual({hasCaption: false})
    expect(editor.features.manipulation.addFigureCaption("before")).toBe(true)

    expectBodyToBe('<figure data-origin="remote" id="figure"><figcaption></figcaption><x-media></x-media><img src="photo.png"><p>Notes</p></figure>')
    expect($.anchor).toBe(figure.firstElementChild)
    expect(editor.features.manipulation.getFigureState()).toEqual({hasCaption: true})
    expect(editor.features.manipulation.addFigureCaption("after")).toBe(false)
    expect(figure.querySelectorAll(":scope > figcaption")).toHaveLength(1)
  })

  it("adds a trailing caption to a breadcrumb-selected figure and focuses an existing caption", () => {
    document.body.innerHTML = "<figure><img src=photo.png></figure>"
    $.move(document.body.firstElementChild!)
    editor.features.selection.actions.selectSection({type: "selectSection", path: [0]})

    expect(editor.features.manipulation.addFigureCaption("after")).toBe(true)
    expectBodyToBe('<figure id="figure"><img src="photo.png"><figcaption></figcaption></figure>')
    expect(editor.features.selection.selectedSectionElement).toBeNull()

    $.selectElement(document.querySelector("img")!)
    expect(editor.features.manipulation.editFigureCaption()).toBe(true)
    expect($.anchor).toBe(document.querySelector("figcaption"))
  })
})
