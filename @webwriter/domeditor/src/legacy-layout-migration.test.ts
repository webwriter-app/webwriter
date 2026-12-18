// @vitest-environment happy-dom
import {describe, expect, it} from "vitest"
import {portableLayoutCSS} from "./document-layout"
import {viewportDocumentStyles} from "./document-template"
import {documentLayoutWithPackages, legacyLayoutFor, migrateLegacyLayout} from "./legacy-layout-migration"
import type {PackageEditingConfigEntry, PackageMember, WebWriterPackage} from "./packages"

const pkgName = "@webwriter/pages"
const member = (tagName: string, editingConfig?: PackageEditingConfigEntry): PackageMember => ({
  id: `${pkgName}/widgets/${tagName}`, packageName: pkgName, packageVersion: "1.0.0",
  exportName: `./widgets/${tagName}.js`, kind: "widget", tagName, label: tagName, insertable: true, editingConfig,
})
const pkg: WebWriterPackage = {
  name: pkgName, version: "1.0.0", label: "Layouts", authors: [], keywords: [], links: {}, scripts: [], styles: [],
  members: [
    member("webwriter-canvas", {content: "flow*", layout: {viewport: "infinite"}}),
    member("webwriter-board", {content: "flow*", layout: {}}),
    member("webwriter-slides", {content: "webwriter-page+", layout: {}}),
    member("webwriter-page", {content: "flow*"}),
  ],
}
const parse = (html: string) => new DOMParser().parseFromString(html, "text/html")

describe("migrating native layouts to installed widgets", () => {
  it("requires the known Pages host and page export in the same package", () => {
    expect(legacyLayoutFor("slides", [pkg])?.page).toBe("webwriter-page")
    const incomplete = {...pkg, members: pkg.members.filter(widget => widget.tagName !== "webwriter-page")}
    expect(legacyLayoutFor("slides", [incomplete])).toBeUndefined()
    const other = {...pkg, name: "@example/deck", members: pkg.members.map(item => ({
      ...item, packageName: "@example/deck",
    }))}
    expect(legacyLayoutFor("slides", [other])).toBeUndefined()
    const alternate = {...pkg, members: pkg.members.map(item => ({...item, editingConfig: {layout: {variant: "other"}}}))}
    expect(legacyLayoutFor("slides", [alternate])).toBeUndefined()
    const doc = parse('<body class="ww-slides"><div class="ww-slides-viewport"><section class="ww-slide"></section></div></body>')
    expect(migrateLegacyLayout(doc, [])).toBe(false)
    expect(doc.body.className).toBe("ww-slides")
  })

  it("moves Canvas content and starting bounds, preserving styles, namespace and node identity", () => {
    const doc = parse(`<head><style>${portableLayoutCSS.canvas}</style><style id="theme">#first { color: red }</style></head>
      <body class="authored ww-canvas" lang="fr"><!-- keep --><p id="first" style="left:20px;top:-40px">Texte</p>
        <svg id="figure" xmlns="http://www.w3.org/2000/svg"><rect width="20"/></svg>
        <div class="ww-canvas-starting-view" style="left:0;top:-80px;width:600px;height:400px"></div>
      </body>`)
    const authored = doc.getElementById("first")
    const graphic = doc.getElementById("figure")
    expect(migrateLegacyLayout(doc, [pkg])).toBe(true)
    expect(doc.body.className).toBe("authored")
    expect(doc.body.lang).toBe("fr")
    expect(doc.querySelector("webwriter-canvas[role=document] > #first")).toBe(authored)
    expect(doc.querySelector("webwriter-canvas[role=document] > #figure")).toBe(graphic)
    expect(graphic?.namespaceURI).toBe("http://www.w3.org/2000/svg")
    expect(doc.querySelector("webwriter-canvas .ww-canvas-starting-view")?.getAttribute("style")).toContain("top:-80px")
    expect(doc.querySelector("webwriter-canvas")?.innerHTML).toContain("<!-- keep -->")
    expect(doc.head.querySelector("#theme")?.textContent).toBe("#first { color: red }")
    expect(Array.from(doc.head.querySelectorAll("style")).map(style => style.textContent))
      .toEqual(["#first { color: red }", viewportDocumentStyles])
    expect(documentLayoutWithPackages(doc.body, [pkg])).toBe("canvas")
    const saved = doc.documentElement.outerHTML
    expect(migrateLegacyLayout(doc, [pkg])).toBe(false)
    expect(doc.documentElement.outerHTML).toBe(saved)
  })

  it("keeps authored Board headings, cards, groups and links intact", () => {
    const doc = parse('<body class="ww-board"><section class="ww-board-group" id="group"><h2>Topic</h2>'
      + '<section class="ww-board-column" data-label="curated"><h2>Column</h2><article class="ww-board-card" id="card"><a href="#group">Topic</a></article></section>'
      + '</section></body>')
    const oldGroup = doc.querySelector(".ww-board-group")
    expect(migrateLegacyLayout(doc, [pkg])).toBe(true)
    expect(doc.querySelector("webwriter-board[role=document] > .ww-board-group")).toBe(oldGroup)
    expect(doc.querySelector("#card a")?.getAttribute("href")).toBe("#group")
    expect(doc.querySelector(".ww-board-column")?.getAttribute("data-label")).toBe("curated")
  })

  const nativeSlides = '<body class="ww-slides"><div class="ww-slides-viewport"><section class="ww-slide custom" id="one" data-note="keep">'
    + '<h2 style="left:25px;top:50px">Title</h2><nav class="ww-slide-directions" aria-label="Slide navigation" contenteditable="false">'
    + '<a class="ww-slide-previous" aria-label="Previous slide" draggable="false" aria-disabled="true">‹</a>'
    + '<a class="ww-slide-next" aria-label="Next slide" draggable="false" href="#two">›</a></nav>'
    + '</section><!-- between --><section class="ww-slide" id="two"><p><a href="#one">Back</a></p></section></div>'
    + '<nav class="ww-slides-navigation" aria-label="Slides" contenteditable="false">'
    + '<a href="#one" aria-label="Slide 1" draggable="false">1</a><a href="#two" aria-label="Slide 2" draggable="false">2</a></nav></body>'

  it("moves authored slide items, preserving exported slide anchors and removing generated navigation", () => {
    const doc = parse(nativeSlides)
    const oldTitle = doc.querySelector("h2")
    expect(migrateLegacyLayout(doc, [pkg])).toBe(true)
    const slides = doc.querySelectorAll("webwriter-slides[role=document] > webwriter-page")
    expect(Array.from(slides, slide => slide.id)).toEqual(["one", "two"])
    expect(slides[0].className).toBe("custom")
    expect(slides[0].getAttribute("data-note")).toBe("keep")
    expect(slides[0].querySelector("h2")).toBe(oldTitle)
    expect(slides[1].querySelector("a")?.getAttribute("href")).toBe("#one")
    expect(slides[0].nextSibling?.textContent).toBe(" between ")
    expect(doc.querySelector("nav")).toBeNull()
  })

  it.each([
    ["custom navigation link text", nativeSlides.replace(">2</a>", ">Written by an author</a>")],
    ["custom wrapper metadata", nativeSlides.replace('class="ww-slides-viewport"', 'class="ww-slides-viewport" id="deck"')],
    ["unknown canvas siblings", '<body class="ww-canvas">Unwrapped authored content</body>'],
    ["conflicting native markers", '<body class="ww-canvas ww-board"><p>Text</p></body>'],
  ])("keeps an untouched native fallback for %s", (_, html) => {
    const doc = parse(html)
    const before = doc.documentElement.outerHTML
    expect(migrateLegacyLayout(doc, [pkg])).toBe(false)
    expect(doc.documentElement.outerHTML).toBe(before)
  })
})
