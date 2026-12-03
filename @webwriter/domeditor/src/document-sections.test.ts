// @vitest-environment happy-dom
import {describe, expect, it} from "vitest"
import {flattenDocumentSections} from "./document-sections"
import {popupContentForToggle} from "./element-names"
import {hydrateDistributionInstructions, localDistributionInstruction} from "./distribution-dom"
import {emptyDistributionConfig, encodeDistributionConfig} from "./distribution.js"

const body = (html: string) => new DOMParser().parseFromString(html, "text/html").body

describe("flattening document sections", () => {
  it("keeps child nodes in order, even inside lists and templates", () => {
    const root = body(`<main><section><h2>Heading</h2><div><!--note--><p id="text">Text</p></div></section>
      <ol><li><aside><article><p>Item</p></article></aside></li></ol>
      <footer><address>Contact</address></footer><header><nav><search>Search</search></nav></header>
      <template><div><p>Template</p></div></template></main>`)
    const paragraph = root.querySelector("#text")
    flattenDocumentSections(root)
    expect(root.querySelector("div, section, article, aside, header, footer, main, nav, search, address")).toBeNull()
    expect(root.children[1]).toBe(paragraph)
    expect(paragraph?.previousSibling?.nodeType).toBe(Node.COMMENT_NODE)
    expect(root.querySelector("ol > li > p")?.textContent).toBe("Item")
    expect(root.querySelector("template")?.innerHTML).toBe("<p>Template</p>")
    expect(root.textContent).toContain("Contact")
    expect(root.textContent).toContain("Search")
  })

  it("recognizes layout primitives in their document positions", () => {
    const flow = body('<div role="document"><div><p>Viewport content</p></div></div>')
    flattenDocumentSections(flow)
    expect(flow.innerHTML).toBe('<div role="document"><p>Viewport content</p></div>')

    const slides = body(`<body class="ww-slides"><main><div class="ww-slides-viewport"><section class="ww-slide" id="slide">
      <aside><p>Slide</p></aside><nav class="ww-slide-directions"></nav><div class="ww-slides-viewport"><p>Item</p></div>
      </section></div></main><nav class="ww-slides-navigation"></nav></body>`)
    flattenDocumentSections(slides)
    expect(slides.querySelector(":scope > div.ww-slides-viewport > section.ww-slide#slide > nav.ww-slide-directions")).not.toBeNull()
    expect(slides.querySelector(":scope > nav.ww-slides-navigation")).not.toBeNull()
    expect(slides.querySelectorAll("#slide > p")).toHaveLength(2)
    expect(slides.querySelectorAll("div")).toHaveLength(1)

    const board = body(`<body class="ww-board"><section class="ww-board-group"><section class="ww-board-column">
      <div><article class="ww-board-card"><aside><p>Card</p></aside></article></div>
      </section></section><article class="ww-board-card"><p>Misplaced</p></article></body>`)
    flattenDocumentSections(board)
    expect(board.querySelector(".ww-board-group > .ww-board-column > .ww-board-card > p")?.textContent).toBe("Card")
    expect(board.querySelectorAll("article.ww-board-card")).toHaveLength(1)
    expect(board.querySelector(":scope > p")?.textContent).toBe("Misplaced")

    const canvas = body('<body class="ww-canvas"><div class="ww-canvas-starting-view"></div><div><p>Item</p></div></body>')
    flattenDocumentSections(canvas)
    expect(canvas.querySelector(".ww-canvas-starting-view + p")?.textContent).toBe("Item")
  })

  it("uses the destination of detached markup and unwraps misleading layout classes in normal flow", () => {
    const slides = body('<body class="ww-slides"><div class="ww-slides-viewport"></div></body>')
    const template = slides.ownerDocument.createElement("template")
    template.innerHTML = '<div style="display:grid"><section class="ww-slide"><p>Slide</p></section></div>'
    flattenDocumentSections(template.content, slides.firstElementChild!)
    expect(template.innerHTML).toBe('<section class="ww-slide"><p>Slide</p></section>')
    flattenDocumentSections(template.content, body(""))
    expect(template.innerHTML).toBe("<p>Slide</p>")
  })

  it("keeps sections that carry their own reader policy, parsed or hydrated", () => {
    const policy = `<?ww-distribute ${encodeDistributionConfig({...emptyDistributionConfig(), permissions: ["edit"]})}?>`
    for(const hydrate of [false, true]) {
      const root = body(`<div><section id="private"><p>Private</p>${policy}</section><article><p>Open</p></article></div>`)
      if(hydrate) hydrateDistributionInstructions(root)
      flattenDocumentSections(root)
      const section = root.querySelector(":scope > section#private")!
      expect(section.querySelector(":scope > p")?.textContent).toBe("Private")
      expect(localDistributionInstruction(section)?.config.permissions).toEqual(["edit"])
      expect(localDistributionInstruction(root)).toBeUndefined()
      expect(root.querySelector("div, article")).toBeNull()
    }
  })

  it("keeps attributed sections with their original content", () => {
    const root = body('<div><section data-ww-attribution-name="Ada"><div><p>Credited</p></div></section><p>Other</p></div>')
    const section = root.querySelector("section")!, content = section.querySelector("p")!
    flattenDocumentSections(root)
    expect(root.firstElementChild).toBe(section)
    expect(section.firstElementChild).toBe(content)
    expect(section.getAttribute("data-ww-attribution-name")).toBe("Ada")
    expect(section.nextElementSibling?.textContent).toBe("Other")
  })

  it("preserves popover targets, quotes, figures and opaque widget internals", () => {
    const root = body(`<section><p>A <span class="ww-popup"><button popovertarget="term">term</button></span></p>
      <div class="ww-popup-content" popover id="term" role="dialog"><aside><p>Meaning</p></aside></div>
      <div class="ww-popup"><button popovertarget="legacy">Legacy</button><div id="legacy" popover><p>Content</p></div></div>
      <map><area popovertarget="hotspot"></map><div popover="auto" id="hotspot"><p>Hotspot</p></div>
      <dialog id="dialog"><p>Dialog</p></dialog><blockquote cite="https://example.test"><p>Quote</p></blockquote>
      <figure id="figure"><figcaption>Caption</figcaption></figure>
      <example-widget><div slot="content">Widget content</div></example-widget><div is="custom-division"><section>Custom</section></div></section>`)
    const popup = root.querySelector("#term")!
    const legacy = root.querySelector("#legacy")!
    const hotspot = root.querySelector("#hotspot")!
    flattenDocumentSections(root)
    expect(popupContentForToggle(root.querySelector('button[popovertarget="term"]')!)).toBe(popup)
    expect(popupContentForToggle(root.querySelector('button[popovertarget="legacy"]')!)).toBe(legacy)
    expect(hotspot.parentElement).toBe(root)
    expect(popup.innerHTML).toBe("<p>Meaning</p>")
    expect(root.querySelector("dialog#dialog")).not.toBeNull()
    expect(root.querySelector("blockquote[cite] > p")?.textContent).toBe("Quote")
    expect(root.querySelector("figure#figure > figcaption")?.textContent).toBe("Caption")
    expect(root.querySelector("example-widget > div[slot]")?.textContent).toBe("Widget content")
    expect(root.querySelector("div[is] > section")?.textContent).toBe("Custom")
  })
})
