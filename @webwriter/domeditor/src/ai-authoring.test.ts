// @vitest-environment happy-dom
import {describe, expect, it} from "vitest"
import {aiAuthoringGuide, aiAuthoringProblems, aiElementBrief, aiElementBriefs, aiLinkBriefs, authoredVocabulary, authorSettableStyleProperty, ribbonElementTags} from "./ai-authoring"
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
    expect(layout).toContain("ww-slides-viewport")
    expect(layout).toContain("under body")
    expect(layout).toContain("ww-slide")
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

  it("leaves widget attributes, widget internals and SVG to their own rules", () => {
    expect(aiAuthoringProblems(fragment(`<webwriter-x height="400" width="600" class="compact"><div class="slot-row" style="--x: 1"></div></webwriter-x><svg viewBox="0 0 10 10" width="10"><rect class="shape" width="5" height="5"/></svg>`), empty)).toEqual([])
  })
})
