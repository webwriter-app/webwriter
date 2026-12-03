// @vitest-environment happy-dom
import {afterEach, describe, expect, it} from "vitest"
import {html, render} from "lit"
import {boardWindow, densestViewport, digestBlocks, digestDocument, documentMiniature, fitFormulas, heroPictures, miniatureHero, visibleBlocks, widgetKey, type MiniatureBlock, type MiniatureUnit} from "./document-miniature"
import {looksLikeText} from "./document-miniature-media"
import {attachWidgetSnapshots, findWidget, miniatureWidgets} from "./document-miniature-widgets"
import {exampleDocuments, loadExampleDocument} from "./example-documents"
import {setLanguage} from "./site-language"

afterEach(() => { setLanguage("en", false); document.body.replaceChildren() })

const parse = (body: string, {head = "", bodyClass = ""} = {}) =>
  new DOMParser().parseFromString(`<!doctype html><html lang="en"><head>${head}</head><body class="${bodyClass}">${body}</body></html>`, "text/html")
const compact = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, "")
const draw = (template: unknown) => {
  const container = document.createElement("div")
  document.body.append(container)
  render(html`${template}`, container)
  return container
}
const kinds = (blocks: MiniatureBlock[]) => blocks.map(block => block.kind)
const snapshot = "data:image/webp;base64,AAAA"

describe("document digest", () => {
  it.each(exampleDocuments.flatMap(example => ["en", "de"].map(language => ({...example, language}))))("reads $id in $language from its structure alone", async ({id, layout, language}) => {
    setLanguage(language as "en" | "de", false)
    const source = await loadExampleDocument(id)
    const digest = digestDocument(source)
    expect(digest.layout).toBe(layout)
    expect(digest.lang).toMatch(new RegExp(`^${language}`))
    expect(digest.title).not.toBe("")
    expect(digest.units.some(unit => unit.blocks.length || unit.cards?.length)).toBe(true)
    if(layout === "canvas") expect(digest.viewport && digest.units.every(unit => unit.box)).toBeTruthy()
    if(layout === "board") expect(digest.units.filter(unit => unit.title).length).toBeGreaterThanOrEqual(3)
    for(const block of miniatureWidgets(digest, Infinity)) expect(findWidget(source, block.key)?.localName).toBe(block.tag)

    const lesson = compact(source.documentElement.textContent)
    const container = draw(documentMiniature(digest))
    expect(container.querySelector(".format.card")).not.toBeNull()
    expect(container.querySelector(`.frame.${layout}`)).not.toBeNull()
    const words = [...container.querySelectorAll(".mini :is(p, h4, h5, b, li, figcaption, td, th)")].map(element => compact(element.textContent)).filter(Boolean)
    for(const text of words) expect(lesson).toContain(text.replace(/…$/, ""))
  })

  it("reads headings, bold paragraphs, lists, tables, and formulas, and leaves out hidden content", () => {
    const digest = digestDocument(parse(`<h1>Plants</h1><p><b>Light matters</b></p><p>Plants need light. They also need water. And soil.</p>
      <ul><li>Water</li><li>Light</li></ul><table><tr><th>Plant</th><th>Light</th></tr><tr><td>Fern</td><td>Low</td></tr></table>
      <p><math style="color: red" onclick="alert(1)"><mi>x</mi><mo>=</mo><mfrac><mi>a</mi><mi>b</mi></mfrac><mo>+</mo><mi>c</mi></math></p>
      <p hidden>Secret</p><p aria-hidden="true">Also secret</p><script>alert(1)</script>`, {head: "<title>Growing plants</title>"}))
    expect(digest.title).toBe("Growing plants")
    const [unit] = digest.units
    expect(kinds(unit.blocks)).toEqual(["heading", "heading", "text", "list", "table", "math"])
    expect(unit.blocks[1]).toMatchObject({kind: "heading", level: 4, text: "Light matters"})
    expect(unit.blocks[2]).toMatchObject({text: "Plants need light. They also need water."})
    expect(JSON.stringify(digest)).not.toMatch(/Secret|alert|onclick|color: red/)
    expect(unit.blocks[5]).toMatchObject({kind: "math", markup: expect.stringContaining("<mfrac>")})
  })

  it("keeps safe MathML and drops embedded elements and external references", () => {
    const source = parse(`<math display="block" style="--ww-miniature: important">
      <semantics><mfrac><mi mathvariant="normal" onclick="alert(1)">x</mi><mn href="https://example.com">2</mn></mfrac>
      <annotation-xml encoding="text/html"><img src="https://example.com/tracker.png"><x-widget></x-widget></annotation-xml>
      </semantics></math>`)
    const digest = digestDocument(source)
    expect(digest.formulas[0].markup).toContain('mathvariant="normal"')
    expect(JSON.stringify(digest)).not.toMatch(/annotation|tracker|example.com|onclick|x-widget/)
    const card = draw(documentMiniature(digest))
    const equation = card.querySelector(".hero math")
    expect(equation?.namespaceURI).toBe("http://www.w3.org/1998/Math/MathML")
    expect(equation?.querySelector("mfrac")).not.toBeNull()
  })

  it("falls back to English segmentation when the authored language tag is invalid", () => {
    const source = parse("<p>First sentence. Second sentence. Third sentence.</p>")
    source.documentElement.lang = "bad_lang!"
    expect(digestDocument(source)).toMatchObject({lang: "en", units: [{blocks: [{text: "First sentence. Second sentence."}]}]})
  })

  it("shows images marked important at the top, else a gallery spread across the document", () => {
    const images = Array.from({length: 9}, (_, index) => `<p>Step ${index}</p><img src="${index}.png">`).join("")
    const heroes = (markup: string) => heroPictures(digestDocument(parse(markup)))
    expect(heroes(images)).toEqual(["0.png", "1.png", "3.png", "4.png", "6.png", "7.png"])
    expect(heroes(`${images}<figure style="--ww-miniature: important"><img src="cover.png"></figure>`)).toEqual(["cover.png"])
    expect(heroes(`<img src="icon.png" width="32"><img src="banner.png" width="1000" height="100"><img src="photo.png">`)).toEqual(["photo.png"])
    const container = draw(documentMiniature(digestDocument(parse(images))))
    expect(container.querySelectorAll(".hero .gallery img")).toHaveLength(6)
  })

  it("builds pictures from standalone media only, never from text, formulas, or widgets", () => {
    const source = parse(`<p>An <img src="inline.png"> icon in text.</p><ul><li>Item <img src="item.png"></li></ul><table><tr><td>Cell <img src="cell.png"></td></tr></table>
      <p><math><mi>x</mi><mo>=</mo><mfrac><mi>a</mi><mi>b</mi></mfrac><mo>+</mo><mi>c</mi></math></p><x-chart></x-chart>
      <p><img src="alone.png"></p><figure><img src="figure.png"><figcaption>Caption</figcaption></figure>
      <video src="clip.webm"></video><video src="trailer.mp4" poster="poster.jpg"></video><audio><source src="song.mp3"></audio>`)
    const digest = digestDocument(source)
    expect(digest.media.map(media => media.src)).toEqual(["alone.png", "figure.png", "clip.webm", "trailer.mp4", "song.mp3"])
    expect(heroPictures(digest)).toEqual(["alone.png", "figure.png", "poster.jpg"])
    Object.assign(digest.media[0], {textual: true})
    Object.assign(digest.media[2], {frame: "data:image/webp;base64,RlJBTUU="})
    expect(heroPictures(digest)).toEqual(["figure.png", "data:image/webp;base64,RlJBTUU=", "poster.jpg"])
    // A picture whose site does not let a capture copy it would show as an empty box.
    Object.assign(digest.media[1], {blocked: true})
    expect(heroPictures(digest)).toEqual(["data:image/webp;base64,RlJBTUU=", "poster.jpg"])
    expect(digestDocument(parse(`<li style="--ww-miniature: important">Marked <img src="marked.png"></li>`)).media).toMatchObject([{src: "marked.png", important: true}])
    // A grid of pictures laid out in a table, or a picture beside paragraphs, is media rather than text.
    expect(digestDocument(parse(`<table><tr><td><picture><img src="a.jpg"></picture></td><td><p>Some words.</p><picture><img src="b.jpg"></picture></td></tr></table>`)).media.map(media => media.src)).toEqual(["a.jpg", "b.jpg"])
  })

  it("shows one waveform when a document has recordings but no pictures", () => {
    const digest = digestDocument(parse(`<h1>Rhythms</h1><p>Listen.</p><audio src="one.mp3"></audio><audio src="two.mp3"></audio>`))
    expect(heroPictures(digest)).toEqual([])
    Object.assign(digest.media[0], {waveform: "data:image/webp;base64,V0FWRQ=="})
    Object.assign(digest.media[1], {waveform: "data:image/webp;base64,VFdP"})
    expect(heroPictures(digest)).toEqual(["data:image/webp;base64,V0FWRQ=="])
  })

  it("falls back from media to widgets drawn as pictures, then equations, then the title", () => {
    const source = parse(`<h1>Pendulum</h1><p>The period <math><mi>T</mi></math> depends on the length.</p>
      <p>For small angles, <math><mi>T</mi><mo>=</mo><mn>2</mn><mi>π</mi><msqrt><mfrac><mi>l</mi><mi>g</mi></mfrac></msqrt></math> holds, so</p>
      <p><math><msup><mi>T</mi><mn>2</mn></msup><mo>=</mo><mfrac><mrow><mn>4</mn><msup><mi>π</mi><mn>2</mn></msup></mrow><mi>g</mi></mfrac><mo>·</mo><mi>l</mi></math></p>
      <p><math><mi>a</mi><mo>+</mo><mi>b</mi><mo>+</mo><mi>c</mi></math></p><x-chart></x-chart><x-scene></x-scene>`)
    const digest = digestDocument(source)
    // A variable named in a sentence, or a sum without a relation, is not an equation to show.
    expect(digest.formulas.map(formula => formula.markup)).toEqual([expect.stringContaining("<msqrt>"), expect.stringContaining("<msup>")])
    expect(miniatureHero(digest)).toMatchObject({kind: "formulas", markup: digest.formulas.map(formula => formula.markup)})
    let card = draw(documentMiniature(digest))
    expect(card.querySelectorAll(".hero.formulas math")).toHaveLength(2)
    expect(card.querySelector(".format > h2.title")?.textContent).toBe("Pendulum")

    // Snapshots that are mostly text, thin strips, or very tall do not read as pictures; one widget that does comes first.
    const [chart, scene] = digestBlocks(digest).filter(block => block.kind === "widget")
    attachWidgetSnapshots(digest, {snapshots: {"x-chart@0": snapshot, "x-scene@0": "data:image/webp;base64,U0NFTkU="}})
    for(const reading of [{textual: true}, {ratio: .1}, {ratio: 3}]) {
      Object.assign(chart, {textual: false, ratio: .5}, reading)
      Object.assign(scene, {textual: false, ratio: .5}, reading)
      expect(miniatureHero(digest).kind).toBe("formulas")
    }
    Object.assign(scene, {ratio: .5, textual: false})
    expect(miniatureHero(digest)).toEqual({kind: "widgets", shots: [{src: "data:image/webp;base64,U0NFTkU=", ratio: .5}]})
    card = draw(documentMiniature(digest))
    // One snapshot twice as wide as tall makes the top of the card that shape.
    expect(card.querySelector(".hero.shots")?.getAttribute("style")).toBe("aspect-ratio: 2.000")
    expect(card.querySelector(`.hero.shots img[src="data:image/webp;base64,U0NFTkU="]`)).not.toBeNull()
    // Marked widgets and formulas count whatever they look like.
    chart.important = true
    expect(miniatureHero(digest)).toMatchObject({kind: "widgets", shots: [{src: snapshot}]})
    source.querySelectorAll("math")[3].setAttribute("style", "--ww-miniature: important")
    expect(digestDocument(source).formulas.map(formula => Boolean(formula.important))).toEqual([false, false, true])
    expect(miniatureHero(digestDocument(source))).toMatchObject({kind: "formulas", markup: [expect.stringContaining("<mi>a</mi>")]})
    // Media come before all of these.
    expect(miniatureHero(digestDocument(parse(`<img src="photo.png"><math><mi>x</mi><mo>=</mo><mn>1</mn><mo>+</mo><mi>y</mi></math>`))).kind).toBe("pictures")

    // With nothing else to show, the title takes the top of the card, readable on the accent, and is not repeated.
    const plain = digestDocument(parse(`<h1 style="color: #f5c400">Notes</h1><p>Only words.</p>`))
    expect(miniatureHero(plain)).toEqual({kind: "title", text: "Notes"})
    card = draw(documentMiniature(plain))
    expect(card.querySelector(".hero.cover")?.textContent).toBe("Notes")
    expect(card.querySelector<HTMLElement>(".hero.cover")?.style.color).toBe("#172033")
    expect(card.querySelector(".format > h2.title")).toBeNull()
    expect(draw(documentMiniature(digestDocument(parse(`<h1 style="color: #1e4d8c">Notes</h1>`)))).querySelector<HTMLElement>(".hero.cover")?.style.color).toBe("#fff")
  })

  it("sizes equations side by side to the largest size at which both fit", () => {
    const digest = digestDocument(parse(`<p><math><mi>y</mi><mo>=</mo><mi>m</mi><mi>x</mi></math></p><p><math><mi>E</mi><mo>=</mo><mi>m</mi><msup><mi>c</mi><mn>2</mn></msup></math></p>`))
    const card = draw(html`<style>.formulas math {font-size: 28px}</style>${documentMiniature(digest)}`)
    const box = (width: number, height: number) => () => ({width, height, x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, toJSON: () => ({})})
    const cells = [...card.querySelectorAll<HTMLElement>(".formulas > div")]
    cells.forEach(cell => cell.getBoundingClientRect = box(170, 100))
    const [first, second] = cells.map(cell => cell.querySelector<HTMLElement>("math")!)
    first.getBoundingClientRect = box(81, 40)
    second.getBoundingClientRect = box(324, 40)
    fitFormulas(card)
    expect([first.style.fontSize, second.style.fontSize]).toEqual(["14px", "14px"])
  })

  it("draws play marks as SVG, since captures lose pseudo-elements", () => {
    const card = draw(documentMiniature(digestDocument(parse(`<h1>Clips</h1><p>Watch and listen.</p><video src="clip.webm"></video><audio src="song.mp3"></audio>`))))
    expect(card.querySelector(".video i > svg.play path")).not.toBeNull()
    expect(card.querySelector(".audio > svg.play + i")).not.toBeNull()
  })

  it("tells pictures of text from photographs and diagrams", () => {
    const pixels = (paint: (index: number) => [number, number, number]) => Uint8ClampedArray.from({length: 48 * 48 * 4}, (_, offset) => offset % 4 === 3 ? 255 : paint(Math.floor(offset / 4))[offset % 4])
    expect(looksLikeText(pixels(index => index % 7 === 0 ? [30, 30, 30] : [255, 255, 255]))).toBe(true)
    expect(looksLikeText(pixels(index => [index % 255, (index * 3) % 255, 90]))).toBe(false)
    expect(looksLikeText(pixels(index => index % 7 === 0 ? [220, 40, 40] : [255, 255, 255]))).toBe(false)
  })

  it("keeps blocks marked important in the miniature and in view", () => {
    const paragraphs = Array.from({length: 30}, (_, index) => `<p>Paragraph ${index} is here.</p>`).join("")
    const digest = digestDocument(parse(`${paragraphs}<section style="--ww-miniature: important"><p>The key idea.</p></section>`))
    expect(digest.units[0].blocks.at(-1)).toMatchObject({text: "The key idea.", important: true})
    const text = draw(documentMiniature(digest)).querySelector(".sheet")!.textContent!
    expect(text).toContain("The key idea.")
    expect(text).not.toContain("Paragraph 20")
    const column = (blocks: MiniatureBlock[]): MiniatureUnit => ({title: "Column", width: 600, blocks})
    const plain: MiniatureBlock = {kind: "text", text: "Read this"}
    expect(boardWindow([column([plain]), column([plain]), column([plain]), column([plain]), column([{...plain, important: true}])])).toBeGreaterThan(0)
  })

  it("shows a widget's snapshot in place of the text read from inside it", () => {
    const source = parse(`<x-quiz id="quiz"><p>Which plant needs the least light?</p></x-quiz><x-chart></x-chart>`)
    const digest = digestDocument(source)
    const blocks = digest.units[0].blocks
    expect(blocks).toMatchObject([{kind: "widget", tag: "x-quiz", key: "#quiz"}, {kind: "text", within: "#quiz"}, {kind: "widget", tag: "x-chart", key: "x-chart@0", label: "X chart"}])
    expect(kinds(visibleBlocks(blocks))).toEqual(["text", "widget"])
    attachWidgetSnapshots(digest, {snapshots: {"#quiz": snapshot}})
    expect(kinds(visibleBlocks(blocks))).toEqual(["widget", "widget"])
    expect(draw(documentMiniature(digest)).querySelector(`.shot img[src="${snapshot}"]`)).not.toBeNull()
    expect(findWidget(source, "x-chart@0")).toBe(source.querySelector("x-chart"))
    expect(widgetKey(source.querySelector("x-quiz")!)).toBe("#quiz")
  })

  it("places canvas items, keeps arrows as sanitized drawings, and panels as shapes", () => {
    const digest = digestDocument(parse(`
      <div class="ww-canvas-starting-view" style="position: absolute; inset: 0px auto auto 0px; width: 800px; height: 600px"></div>
      <h1 style="position: absolute; inset: 40px auto auto 40px; width: 600px">River</h1>
      <figure style="position: absolute; inset: 200px auto auto 40px; width: 400px"><img src="river.png" width="400" height="300"></figure>
      <svg style="position: absolute; inset: 100px auto auto 500px; width: 300px; height: 60px; rotate: 25deg" viewBox="0 0 300 60" onload="alert(1)"><foreignObject><div onclick="alert(1)">x</div></foreignObject><polygon points="0,30 300,30" fill="#334155" style="fill: url(javascript:alert(1))"/></svg>
      <svg style="position: absolute; inset: 180px auto auto 20px; width: 460px; height: 380px; z-index: -1; background-color: rgb(255, 255, 255); border-color: rgb(157, 195, 230); border-style: dashed; border-radius: 4px; box-shadow: rgba(0, 0, 0, 0.2) 0px 4px 8px"></svg>
      <p style="position: absolute; inset: 9000px auto auto 9000px">Far away</p>`, {bodyClass: "ww-canvas"}))
    expect(digest.layout).toBe("canvas")
    const shapes = digest.units.filter(unit => unit.shape)
    expect(shapes).toHaveLength(2)
    const arrow = decodeURIComponent(shapes.find(unit => unit.shape!.src)!.shape!.src!)
    expect(arrow).toContain("<polygon")
    expect(arrow).not.toMatch(/foreignObject|onclick|onload|javascript|url\(/)
    expect(shapes.find(unit => unit.rotate)?.rotate).toBe(25)
    expect(shapes.find(unit => !unit.shape!.src)).toMatchObject({z: -1, colors: {dashed: true}, shape: {radius: 4, shadow: true}})
    expect(JSON.stringify(digest)).not.toContain("Far away")
    const container = draw(documentMiniature(digest))
    expect(container.querySelectorAll(".space .shape")).toHaveLength(2)
    expect(container.querySelector(".space .tile img.fill")?.getAttribute("src")).toBe("river.png")
  })

  it("places canvas items positioned by layout CSS and authored left and top", () => {
    const digest = digestDocument(parse(`<p style="left: 80px; top: 100px; inline-size: 500px">Canvas note</p>`, {bodyClass: "ww-canvas"}))
    expect(digest.units[0]).toMatchObject({box: {x: 80, y: 100, width: 500}, blocks: [{text: "Canvas note"}]})
    expect(draw(documentMiniature(digest)).querySelector(".space .tile")?.textContent).toContain("Canvas note")
  })

  it("reads grouped board columns and shows a late card marked important", () => {
    const cards = Array.from({length: 8}, (_, index) => `<article class="ww-board-card"><p>Note ${index}</p></article>`).join("")
    const digest = digestDocument(parse(`<section class="ww-board-group"><h2>Group</h2>
      <section class="ww-board-column"><h2>Column</h2>${cards}
        <article class="ww-board-card" style="--ww-miniature: important"><p>Key note</p></article>
      </section>
      <section is="x-widget" class="ww-board-column"><h2>Widget internals</h2></section>
    </section>`, {bodyClass: "ww-board"}))
    expect(digest.units.map(unit => unit.title)).toEqual(["Column"])
    expect(draw(documentMiniature(digest)).querySelector(".column .note")?.textContent).toContain("Key note")
  })

  it("frames the densest part of a canvas", () => {
    const item = (x: number, y: number, kind: MiniatureBlock["kind"] = "image") =>
      ({box: {x, y, width: 300, height: 200}, blocks: [{kind, src: "a.png", text: "a"} as MiniatureBlock]})
    const view = densestViewport([item(0, 0), item(400, 0), item(0, 300), item(5000, 5000, "text")], 1600, 1.3)!
    expect(view.x).toBeLessThan(0)
    expect(view.x + view.width).toBeGreaterThan(700)
    expect(view.x + view.width).toBeLessThan(5000)
  })

  it("starts boards at their first column unless later columns clearly hold more to see", () => {
    const column = (blocks: MiniatureBlock[]): MiniatureUnit => ({title: "Column", width: 600, blocks})
    const text: MiniatureBlock = {kind: "text", text: "Read this"}
    const image: MiniatureBlock = {kind: "image", src: "a.png"}
    expect(boardWindow([column([text]), column([text]), column([text]), column([text, {kind: "widget", tag: "x-quiz", label: "Quiz", key: "x", snapshot}])])).toBe(0)
    expect(boardWindow([column([text]), column([text]), column([text]), column([image, image]), column([image, image])])).toBeGreaterThan(0)
  })

  it("draws slides as a deck with their titles", () => {
    const digest = digestDocument(parse(`<div class="ww-slides-viewport">
      <section class="ww-slide"><h2>Welcome</h2><p>Today we look at rivers.</p><img src="river.png"></section>
      <section class="ww-slide"><h2>Floods</h2><ul><li>Rain</li><li>Snow</li></ul></section></div>`, {bodyClass: "ww-slides"}))
    expect(digest.layout).toBe("slides")
    expect(digest.units.map(unit => unit.title)).toEqual(["Welcome", "Floods"])
    const container = draw(documentMiniature(digest))
    expect(container.querySelector(".deck .slide b")?.textContent).toBe("Welcome")
    expect(container.querySelectorAll(".strip .slide")).toHaveLength(3)
  })
})
