// @vitest-environment happy-dom
import {describe, expect, it} from "vitest"
import {aiAuthoringGuide, aiAuthoringProblems, aiElementBrief, aiElementBriefs, aiLinkBriefs, authoredVocabulary, authorSettableStyleProperty, freeLayoutProblem, ribbonElementTags} from "./ai-authoring"
import {linkKinds} from "./links"
import {markOptions} from "./marks"

const fragment = (html: string) => {
  const template = document.createElement("template")
  template.innerHTML = html
  return template.content
}
const empty = {classes: new Set<string>(), properties: new Set<string>()}

describe("AI authoring guide", () => {
  it("briefs every element the ribbon inserts, and nothing else", () => {
    const tags = ribbonElementTags()
    expect(tags.filter(tag => !aiElementBrief(tag))).toEqual([])
    expect(Object.keys(aiElementBriefs).filter(tag => !tags.includes(tag))).toEqual([])
    const guide = aiAuthoringGuide()
    for(const tag of tags) expect(guide.elements.some(line => line.includes(`<${tag}>`))).toBe(true)
  })

  it("describes each of WebWriter's link kinds and every mark", () => {
    expect(Object.keys(aiLinkBriefs).sort()).toEqual([...linkKinds].sort())
    const guide = aiAuthoringGuide()
    expect(guide.links).toHaveLength(linkKinds.length)
    for(const {name} of markOptions) expect(guide.marks).toContain(`<${name}>`)
    expect(guide.avoid.join(" ")).toContain("dialog")
  })

  it("explains layout primitives and flattens general section tags", () => {
    const guide = aiAuthoringGuide()
    const layout = guide.layout.join(" ")
    expect(layout).toContain("Document flow")
    expect(layout).toContain("are rejected and stripped")
    expect(layout).toContain("layout: \"board\", \"canvas\", or \"slides\"")
    expect(layout).toContain("ww-canvas-starting-view")
    expect(layout).toContain("ww-canvas")
    expect(layout).toContain("one slide per string in slides")
    expect(layout).toContain("using the installed package when available")
    expect(layout).toContain("ww-board-column")
    expect(layout).toContain("ww-board-card")
    expect(layout).toContain("ww-board-group")
    expect(layout).toContain("direct body child")
    expect(layout).not.toMatch(/grid-template-columns|display:grid|display:flex|column-count/)
    expect(guide.links.join(" ")).toContain('<div class="ww-popup-content"')
    expect(guide.elements.join(" ")).toContain("<blockquote>")
    expect(guide.elements.join(" ")).toContain("<figure>")
  })

  it("accepts the Style drawer's properties, their shorthands and theme properties", () => {
    for(const name of ["color", "grid-template-columns", "border", "border-left", "background", "text-decoration", "columns", "--ww-font-family", "--ww-theme-accent-2"]) {
      expect(authorSettableStyleProperty(name), name).toBe(true)
    }
    for(const name of ["--brand-color", "font-variant", "-webkit-text-stroke"]) expect(authorSettableStyleProperty(name), name).toBe(false)
  })
})

describe("AI authoring problems", () => {
  it("reports invented classes, properties authors cannot set and presentational attributes", () => {
    const problems = aiAuthoringProblems(fragment(`<p class="lead" style="color: red; --brand: blue" align="center">Text</p><table border="1"><tr><td width="40">1</td></tr></table>`), empty)
    expect(problems.join("\n")).toMatch(/class="lead"/)
    expect(problems.join("\n")).toMatch(/style "--brand"/)
    expect(problems.join("\n")).not.toMatch(/style "color"/)
    expect(problems.join("\n")).toMatch(/<p align>/)
    expect(problems.join("\n")).toMatch(/<table border>/)
    expect(problems.join("\n")).toMatch(/<td width>/)
  })

  it("accepts placement classes, popups, media sizes and what the document already uses", () => {
    const html = `<figure class="ww-float-right" style="border: 1px solid gray; max-width: 40%"><img src="a.png" alt="A" width="200"></figure>
      <p>A <span class="ww-popup"><button type="button" popovertarget="popup-a" style="anchor-name: --popup-a">term</button></span>.</p>
      <div class="ww-popup-content" id="popup-a" role="dialog" popover="auto" style="position-anchor: --popup-a"><p>Meaning</p></div>
      <aside class="note" style="--accent: red">Kept</aside>`
    const existing = fragment(`<aside class="note" style="--accent: red">Old</aside>`)
    expect(aiAuthoringProblems(fragment(html), authoredVocabulary(existing))).toEqual([])
  })

  it("refuses tables that arrange content, but keeps data tables and tables the document already has", () => {
    const problem = (html: string, vocabulary: Parameters<typeof aiAuthoringProblems>[1] = empty) => aiAuthoringProblems(fragment(html), vocabulary).join("\n")
    expect(problem('<table><tr><td><p>Solar</p></td><td><p>Wind</p></td></tr></table>')).toMatch(/<table>: it has no header cells \(th\), so it arranges content/)
    expect(problem('<table><tr><th>Animal</th></tr><tr><td><h3>Owl</h3></td></tr></table>')).toMatch(/a cell holds <h3>/)
    expect(problem('<table><tr><th>Animal</th></tr><tr><td><img src="owl.png" alt="Owl"><p>Hunts at night</p></td></tr></table>')).toMatch(/several blocks/)
    expect(problem('<table><tr><th>Quiz</th></tr><tr><td><webwriter-choice></webwriter-choice></td></tr></table>')).toMatch(/a cell holds <webwriter-choice>/)
    expect(problem('<table><caption>Planets</caption><thead><tr><th>Planet</th><th>Moons</th></tr></thead><tbody><tr><td>Mars <img src="mars.png" alt="Mars"></td><td><p>2</p></td></tr></tbody></table>'
      + '<table><tr><th>Formula</th></tr><tr><td><math><semantics><mi>x</mi><annotation-xml encoding="text/html"></annotation-xml></semantics></math></td></tr></table>')).toBe("")
    const existing = fragment('<table><tr><td>Old</td><td>Layout</td></tr></table>')
    expect(problem('<table><tr><td>Old</td><td>Layout</td></tr></table>', authoredVocabulary(existing))).toBe("")
    expect(problem('<table><tr><td>New</td><td>Layout</td></tr></table>', authoredVocabulary(existing))).toMatch(/no header cells/)
  })

  it("leaves widget attributes, widget internals and SVG to their own rules", () => {
    expect(aiAuthoringProblems(fragment(`<webwriter-x height="400" width="600" class="compact"><div class="slot-row" style="--x: 1"></div></webwriter-x><svg viewBox="0 0 10 10" width="10"><rect class="shape" width="5" height="5"/></svg>`), empty)).toEqual([])
  })
})

describe("free layout checks", () => {
  const slides = (items: string) => fragment(`<div class="ww-slides-viewport"><section class="ww-slide">${items}</section></div>`)

  it("refuses screen units anywhere in Slides and Canvas content", () => {
    expect(freeLayoutProblem(slides('<img src="a.png" alt="" style="left:0px;top:0px;width:1280px;height:100vh">'), "slides")).toMatch(/sized by the screen.*zoomed to fit the screen/)
    expect(freeLayoutProblem(fragment('<section style="left:40px;top:40px;width:300px"><p style="min-height:50dvh">Card</p></section>'), "canvas")).toMatch(/sized by the screen/)
    expect(freeLayoutProblem(fragment('<p style="left:40px;top:40px;width:300px;height:100vh">Text</p>'), "document")).toBeUndefined()
    expect(freeLayoutProblem(fragment('<p style="background-image:url(sky-100vh.png)">Card</p>'), "canvas", document.createElement("section"))).toBeUndefined()
  })

  it("checks the coordinates of items an edit places, wherever it places them", () => {
    const slide = document.createElement("section")
    slide.className = "ww-slide"
    const viewport = document.createElement("div")
    viewport.className = "ww-slides-viewport"
    expect(freeLayoutProblem(fragment('<p>No coordinates</p>'), "slides", slide)).toMatch(/left and top/)
    expect(freeLayoutProblem(fragment('<p style="left:64px;top:600px;height:200px">Too low</p>'), "slides", slide)).toMatch(/within the slide/)
    expect(freeLayoutProblem(fragment('<section class="ww-slide"><h2>Unplaced</h2></section>'), "slides", viewport)).toMatch(/left and top/)
    expect(freeLayoutProblem(fragment('<p>Inside an item</p>'), "slides", document.createElement("p"))).toBeUndefined()
    expect(freeLayoutProblem(fragment('<p style="left:var(--ww-page-gutter, 1.25rem);top:1.25rem">Kept</p>'), "slides", slide, () => true)).toBeUndefined()
    expect(freeLayoutProblem(fragment('<img src="a.png" alt="" style="left:0px;top:80px;width:1280px;height:100%">'), "slides", slide)).toMatch(/sets its height in %/)
    expect(freeLayoutProblem(fragment('<section style="left:40px;top:40px;width:50%"><img src="a.png" alt="" style="width:100%"></section>'), "canvas", document.body)).toMatch(/sets its width in %/)
    expect(freeLayoutProblem(fragment('<section style="left:40px;top:40px;width:300px"><img src="a.png" alt="" style="width:100%"></section>'), "canvas", document.body)).toBeUndefined()
    expect(freeLayoutProblem(fragment('<img src="a.png" alt="" style="left:0px;top:0px;width:1280px;height:720px"><h1 style="left:64px;top:520px;width:1152px">Title</h1>'), "slides", slide)).toBeUndefined()
    expect(freeLayoutProblem(fragment('<p style="left:64px;top:64px;width:400px;height:80px">One</p><p style="left:100px;top:100px;width:400px;height:80px">Two</p>'), "slides", slide)).toMatch(/overlap/)
    const cards = (box = "") => fragment(`<section style="left:40px;top:40px;width:250px;height:100px;padding:16px;border:2px solid gray${box}">A</section><section style="left:325px;top:40px;width:250px;height:100px;padding:16px;border:2px solid gray${box}">B</section>`)
    expect(freeLayoutProblem(cards(), "canvas", document.body)).toMatch(/overlap/)
    expect(freeLayoutProblem(cards(";box-sizing:border-box"), "canvas", document.body)).toBeUndefined()
    expect(freeLayoutProblem(fragment('<p>Unplaced</p>'), "canvas", document.body)).toMatch(/left and top/)
    expect(freeLayoutProblem(fragment('<p>Inside a card</p>'), "canvas", document.createElement("section"))).toBeUndefined()
  })
})
