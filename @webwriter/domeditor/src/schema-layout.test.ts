// @vitest-environment happy-dom
import {describe, expect, it} from "vitest"
import {Schema} from "./schema"

const fragment = (html: string) => {
  const template = document.createElement("template")
  template.innerHTML = html
  return template.content
}

const body = (mode: "canvas" | "slides" | "board" | "document", html = "") => {
  const element = document.body
  element.className = ""
  if(mode !== "document") element.classList.add(`ww-${mode}`)
  element.replaceChildren()
  element.append(fragment(html))
  return element
}

const children = (parent: Element) => Array.from(parent.childNodes)

function expectLayout(schema: Schema, parent: Element, content: Node[], valid: boolean) {
  expect(schema.isContentValid(parent, content)).toBe(valid)
  expect(schema.allowsLayoutChange(parent, content)).toBe(valid)
}

describe("layout-specific document schema", () => {
  it("accepts Canvas items, root SVG, resources, whitespace, comments and one starting view", () => {
    const schema = new Schema()
    schema.extendWidgets([{tagName: "atomic-widget"}])
    const canvas = body("canvas", `
      <!-- note -->
      <h1>Garden</h1>
      <svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="3"></circle></svg>
      <p>Flowers</p>
      <div class="ww-canvas-starting-view"></div>
      <atomic-widget contenteditable="false"></atomic-widget>
      <img alt="Garden plan" src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=">
    `)
    expectLayout(schema, canvas, children(canvas), true)
  })

  it.each([
    ["bare text", "before<p>Body</p>"],
    ["a repeated starting view", '<div class="ww-canvas-starting-view"></div><div class="ww-canvas-starting-view"></div>'],
    ["a Slides viewport", '<div class="ww-slides-viewport"><section class="ww-slide"><p>Slide</p></section></div>'],
    ["a Board column", '<section class="ww-board-column"><h2>Todo</h2></section>'],
  ])("rejects Canvas %s", (_label, html) => {
    const schema = new Schema()
    const canvas = body("canvas", html)
    expectLayout(schema, canvas, children(canvas), false)
  })

  it("rejects a detached Canvas insert when it would duplicate or surround existing items", () => {
    const schema = new Schema()
    const canvas = body("canvas", '<h1>Garden</h1><div class="ww-canvas-starting-view"></div><p>Flowers</p>')
    const duplicate = document.createElement("div")
    duplicate.className = "ww-canvas-starting-view"
    expectLayout(schema, canvas, [...children(canvas), duplicate], false)

    const wrapper = document.createElement("div")
    wrapper.append(fragment('<div class="ww-slides-viewport"><section class="ww-slide"><p>Foreign slide</p></section></div>'))
    expectLayout(schema, canvas, [children(canvas)[0], wrapper, children(canvas)[2]], false)
  })

  it("accepts a Slides body with one viewport, slides, and optional navigation", () => {
    const schema = new Schema()
    const slides = body("slides", `
      <div class="ww-slides-viewport">
        <section class="ww-slide"><h1>Title</h1><svg viewBox="0 0 10 10"><circle r="2"></circle></svg><p>Body</p><nav class="ww-slide-directions"><a href="#next">Next</a></nav></section>
        <section class="ww-slide"><h2>Second</h2><p>More</p></section>
      </div>
      <nav class="ww-slides-navigation"><a href="#one">1</a><a href="#two">2</a></nav>
    `)
    expectLayout(schema, slides, children(slides), true)
    const viewport = slides.querySelector(":scope > .ww-slides-viewport")!
    expectLayout(schema, viewport, children(viewport), true)
  })

  it.each([
    ["a second viewport", '<div class="ww-slides-viewport"><section class="ww-slide"><p>One</p></section></div><div class="ww-slides-viewport"><section class="ww-slide"><p>Two</p></section></div>'],
    ["a slide outside its viewport", '<section class="ww-slide"><p>Orphan</p></section>'],
    ["a slide without a viewport", '<nav class="ww-slides-navigation"></nav>'],
    ["a customized built-in viewport", '<div is="custom-viewport" class="ww-slides-viewport"><section class="ww-slide"><p>One</p></section></div>'],
  ])("rejects Slides with %s", (_label, html) => {
    const schema = new Schema()
    const slides = body("slides", html)
    expectLayout(schema, slides, children(slides), false)
  })

  it("rejects a detached viewport insert beside an existing Slides viewport", () => {
    const schema = new Schema()
    const slides = body("slides", '<div class="ww-slides-viewport"><section class="ww-slide"><p>One</p></section></div>')
    const duplicate = fragment('<div class="ww-slides-viewport"><section class="ww-slide"><p>Two</p></section></div>').firstChild!
    expectLayout(schema, slides, [...children(slides), duplicate], false)
  })

  it("accepts Board columns and groups with the required heading-first structure", () => {
    const schema = new Schema()
    schema.extendWidgets([{tagName: "atomic-widget"}])
    const board = body("board", `
      <section class="ww-board-column"><h2>Backlog</h2><article class="ww-board-card"><p>First</p><atomic-widget><section class="ww-board-column"><h2>Opaque widget content</h2></section></atomic-widget></article></section>
      <section class="ww-board-group"><h2>Later</h2><section class="ww-board-column"><h2>Done</h2><article class="ww-board-card"><p>Second</p></article></section></section>
    `)
    expectLayout(schema, board, children(board), true)
    const group = board.querySelector(".ww-board-group")!
    expectLayout(schema, group, children(group), true)
    for(const column of board.querySelectorAll(".ww-board-column")) {
      expectLayout(schema, column, children(column), true)
      const card = column.querySelector(":scope > .ww-board-card")
      if(card) expectLayout(schema, card, children(card), true)
    }
  })

  it("allows an empty Board", () => {
    const schema = new Schema()
    const board = body("board")
    expectLayout(schema, board, children(board), true)
  })

  it.each([
    ["a column without its heading", '<section class="ww-board-column"><article class="ww-board-card"><p>Card</p></article></section>'],
    ["a card before its heading", '<section class="ww-board-column"><article class="ww-board-card"><p>Card</p></article><h2>Todo</h2></section>'],
    ["a second column heading", '<section class="ww-board-column"><h2>Todo</h2><h2>Later</h2></section>'],
    ["a card directly inside a group", '<section class="ww-board-group"><h2>Group</h2><article class="ww-board-card"><p>Card</p></article></section>'],
    ["a nested group", '<section class="ww-board-group"><h2>Group</h2><section class="ww-board-group"><h2>Nested</h2></section></section>'],
    ["a customized built-in column", '<section is="custom-column" class="ww-board-column"><h2>Todo</h2></section>'],
  ])("rejects Board with %s", (_label, html) => {
    const schema = new Schema()
    const board = body("board", html)
    const parent = html.includes(" is=") ? board : board.querySelector(".ww-board-group") ?? board.querySelector(".ww-board-column")!
    expectLayout(schema, parent, children(parent), false)
  })

  it("rejects layout primitives and wrappers in an ordinary document", () => {
    const schema = new Schema()
    const documentBody = body("document", "<p>Ordinary flow</p>")
    for(const html of [
      '<div class="ww-slides-viewport"><section class="ww-slide"><p>Slide</p></section></div>',
      '<section class="ww-board-column"><h2>Todo</h2></section>',
      '<section><div class="ww-canvas-starting-view"></div></section>',
    ]) {
      const proposed = [...children(documentBody), fragment(html).firstChild!]
      expectLayout(schema, documentBody, proposed, false)
    }
  })
})
