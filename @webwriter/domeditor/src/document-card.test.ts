// @vitest-environment happy-dom
import {describe, expect, it, vi} from "vitest"
import {documentCardSource, documentMiniature, documentPictures, openGraphLocale, readDocumentCard, svgDataURL, withDocumentCard, writeDocumentCard} from "./document-card"

const parse = (html: string) => new DOMParser().parseFromString(html, "text/html")
const saved = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="generator" content="webwriter@1"><title>Inside a leaf</title><style data-ww-theme="base">body{}</style><meta name="description" content="Light into food"><script type="module" src="https://cdn.jsdelivr.net/npm/@webwriter/quiz/x.js"></script></head><body><h1>Inside a leaf</h1><p>Plants turn light into food.</p></body></html>`

describe("document card", () => {
  it("writes the card first in the head, before every style, link and script, with the prefixes it uses", () => {
    const html = writeDocumentCard(saved, {
      heroes: [{src: "data:image/webp;base64,AAA", alt: "A leaf", type: "image/webp", width: 640, height: 427}, {src: "https://example.org/b.jpg", alt: ""}],
      miniature: "data:image/svg+xml,%3Csvg%3E",
    })
    const head = /<head>([\s\S]*)<\/head>/.exec(html)![1]
    expect(head.indexOf("<meta charset")).toBe(0)
    expect(head.indexOf("<title>")).toBeLessThan(head.indexOf("og:image"))
    expect(head.indexOf("name=\"description\"")).toBeLessThan(head.indexOf("og:image"))
    expect(head.indexOf("schema:thumbnailUrl")).toBeLessThan(head.indexOf("<style"))
    expect(head.indexOf("schema:thumbnailUrl")).toBeLessThan(head.indexOf("name=\"viewport\""))
    expect(html).toContain("<html prefix=\"og: https://ogp.me/ns# article: https://ogp.me/ns/article# schema: https://schema.org/\" lang=\"en\">")
    expect(html.match(/<title>/g)).toHaveLength(1)
    expect(html).toContain("<body><h1>Inside a leaf</h1>")
  })

  it("describes the document as an Open Graph article from its own title, description, language and keywords", () => {
    const html = writeDocumentCard(saved.replace("<html lang=\"en\">", "<html lang=\"de\">").replace("<title>", "<meta name=\"keywords\" content=\"Fotosynthese, Blatt\"><title>"), {heroes: [], miniature: null}, {modified: "2026-11-29T16:00:00Z"})
    const head = /<head>([\s\S]*)<\/head>/.exec(html)![1]
    for(const tag of [
      "<meta property=\"og:type\" content=\"article\">",
      "<meta property=\"og:title\" content=\"Inside a leaf\">",
      "<meta property=\"og:description\" content=\"Light into food\">",
      "<meta property=\"og:locale\" content=\"de_DE\">",
      "<meta property=\"article:modified_time\" content=\"2026-11-29T16:00:00Z\">",
      "<meta property=\"article:tag\" content=\"Fotosynthese\"><meta property=\"article:tag\" content=\"Blatt\">",
    ]) expect(head).toContain(tag)
    expect(head.indexOf("og:type")).toBeLessThan(head.indexOf("<style"))
    const again = writeDocumentCard(html, {heroes: [], miniature: null}, {modified: null})
    expect(again.match(/og:type/g)).toHaveLength(1)
    expect(again).not.toContain("article:modified_time")
    expect(openGraphLocale("en")).toBe("en_US")
    expect(openGraphLocale("de-AT")).toBe("de_AT")
    expect(openGraphLocale("")).toBe("")
  })

  it("reads back what it wrote, each hero with its own properties, and replaces an earlier card on the next save", () => {
    const first = writeDocumentCard(saved, {heroes: [{src: "data:image/webp;base64,AAA", alt: "A leaf", type: "image/webp", width: 640, height: 427}], miniature: "data:image/svg+xml,%3Csvg%3E"})
    const second = writeDocumentCard(first, {heroes: [{src: "https://example.org/b.jpg", alt: "Paper leaf"}, {src: "https://example.org/c.jpg", alt: "Stomata"}], miniature: "data:image/svg+xml,%3Csvg%20%2F%3E"})
    expect(second.match(/property="og:image"/g)).toHaveLength(2)
    expect(second.match(/schema:thumbnailUrl/g)).toHaveLength(1)
    expect(second.match(/prefix=/g)).toHaveLength(1)
    expect(readDocumentCard(second)).toEqual({
      title: "Inside a leaf",
      description: "Light into food",
      heroes: [{src: "https://example.org/b.jpg", alt: "Paper leaf"}, {src: "https://example.org/c.jpg", alt: "Stomata"}],
      miniature: "data:image/svg+xml,%3Csvg%20%2F%3E",
    })
    expect(readDocumentCard(first).heroes).toEqual([{src: "data:image/webp;base64,AAA", alt: "A leaf", type: "image/webp", width: 640, height: 427}])
  })

  it("keeps a document's own prefixes and reads nothing past the first script", () => {
    const html = writeDocumentCard(saved.replace("<html lang=\"en\">", "<html lang=\"en\" prefix=\"dc: http://purl.org/dc/terms/\">"), {heroes: [], miniature: null})
    expect(html).toContain("prefix=\"dc: http://purl.org/dc/terms/ og: https://ogp.me/ns# article: https://ogp.me/ns/article# schema: https://schema.org/\"")
    expect(documentCardSource(saved)).not.toContain("cdn.jsdelivr.net")
    expect(readDocumentCard("<html><head><script></script><title>Late</title></head></html>").title).toBe("")
  })

  it("reads metadata containing invalid numeric character references", () => {
    const html = '<html><head><title>Symbols &#945; &#x1F331; &#1114112;</title>'
      + '<meta name="description" content="Text &#x110000; &#xD800; &#0;"></head></html>'
    expect(readDocumentCard(html)).toMatchObject({title: "Symbols α 🌱 �", description: "Text � � �"})
  })

  it("draws a document as a sheet with its own headings, words, tasks and tables", () => {
    const svg = documentMiniature(parse(`<html><body><h1>Exit ticket</h1><p>Answer on your own.</p>
      <webwriter-task><webwriter-task-prompt>Which gas does a leaf take in?</webwriter-task-prompt><webwriter-choice><webwriter-choice-item>Oxygen</webwriter-choice-item><webwriter-choice-item>Carbon dioxide</webwriter-choice-item></webwriter-choice></webwriter-task>
      <table><tr><th>Input</th><th>Ends up as</th></tr><tr><td>Water</td><td></td></tr></table></body></html>`))
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 327 420"/)
    for(const words of ["Exit ticket", "Answer on your own.", "Which gas does a leaf take in?", "Carbon dioxide", "Ends up as"]) expect(svg).toContain(words)
    expect(svg).not.toContain("<script")
  })

  it("draws slides as a deck and a board as its columns", () => {
    const slides = documentMiniature(parse(`<html><body class="ww-slides"><section class="ww-slide"><h1>Inside a leaf</h1><p>How plants turn light into food</p><img src="data:image/png;base64,AA" width="400" height="300"></section><section class="ww-slide"><h2>Chloroplasts</h2></section></body></html>`))
    expect(slides).toContain("Inside a leaf")
    expect(slides).toContain("Chloroplasts")
    expect(slides).toContain("fill=\"#e3e9ef\"")
    const board = documentMiniature(parse(`<html><body class="ww-board"><section class="ww-board-column"><h2>What goes in</h2><article class="ww-board-card"><p><b>Sunlight</b> on the leaf</p></article></section><section class="ww-board-column" style="background-color: #e1f2e7"><h2>What comes out</h2></section></body></html>`))
    expect(board).toContain("What goes in")
    expect(board).toContain("Sunlight")
    expect(board).toContain("fill=\"#e1f2e7\"")
  })

  it("draws positioned Canvas items and omits the starting view and items below the miniature", () => {
    const doc = parse(`<html><body class="ww-canvas">
      <div class="ww-canvas-starting-view" style="left:-1000px;top:-1000px">Starting view</div>
      <p style="left:100px;top:200px;width:120px;height:40px">First note</p>
      <p style="left:180px;top:230px;width:100px;height:40px">Second note</p>
      <img src="data:image/png;base64,AA" alt="Picture" style="left:220px;top:230px;width:80px;height:40px">
      <p style="left:100px;top:680px;width:100px;height:40px">Below the miniature</p>
      </body></html>`)
    const svg = new DOMParser().parseFromString(documentMiniature(doc), "image/svg+xml")

    expect(Array.from(svg.querySelectorAll("text"), node => node.textContent)).toEqual(["First note", "Second note"])
    expect(svg.querySelector('rect[x="8"][y="8"][width="120"][height="40"]')).not.toBeNull()
    expect(svg.querySelector('rect[x="88"][y="38"][width="100"][height="40"]')).not.toBeNull()
    expect(svg.querySelector('rect[x="128"][y="38"][width="80"][height="40"][rx="2"]')).not.toBeNull()
  })

  it("encodes the miniature as a data URL that decodes back to the drawing", () => {
    const svg = documentMiniature(parse("<html><body><h1>A &amp; B #1 100% &quot;&lt;C's&gt;&quot;</h1></body></html>"))
    const url = svgDataURL(svg)
    expect(url.startsWith("data:image/svg+xml,")).toBe(true)
    expect(url).not.toMatch(/[<>#"]/)
    expect(decodeURIComponent(url.slice("data:image/svg+xml,".length))).toBe(svg)
    const drawing = new DOMParser().parseFromString(svg, "image/svg+xml")
    expect(drawing.querySelector("parsererror")).toBeNull()
    expect(drawing.querySelector("text")?.textContent).toBe(`A & B #1 100% "<C's>"`)
  })

  it("takes the document's pictures as heroes in reading order, without repeats, icons or more than four", () => {
    const doc = parse(`<html><body><img src="https://example.org/a.jpg" alt="First"><img src="https://example.org/a.jpg"><img src="data:image/svg+xml,x"><img src="https://example.org/icon.png" width="16" height="16">
      <video poster="https://example.org/v.jpg"></video><img src="/assets/b.jpg" alt="B"><img src="https://example.org/c.jpg"><img src="https://example.org/d.jpg"></body></html>`)
    expect(documentPictures(doc).map(picture => [picture.src, picture.alt])).toEqual([
      ["https://example.org/a.jpg", "First"], ["https://example.org/v.jpg", ""], ["/assets/b.jpg", "B"], ["https://example.org/c.jpg", ""],
    ])
  })

  it("writes the card of a live document into what it saved, linked pictures by their address", async () => {
    const doc = parse(`<html><body><h1>Inside a leaf</h1><img src="https://example.org/leaf.jpg" alt="A leaf"></body></html>`)
    const card = readDocumentCard(await withDocumentCard(saved, doc))
    expect(card.heroes).toEqual([{src: "https://example.org/leaf.jpg", alt: "A leaf"}])
    expect(card.miniature).toMatch(/^data:image\/svg\+xml,/)
    expect(await withDocumentCard("not a document", doc)).toBe("not a document")
  })

  it("uses the raster capture for the Schema.org thumbnail and preserves the Open Graph heroes", async () => {
    const doc = parse(saved.replace("</body>", '<img src="https://example.org/leaf.jpg" alt="A leaf"></body>'))
    const thumbnail = "data:image/webp;base64,AAAA"
    const output = await withDocumentCard(saved, doc, async () => thumbnail)
    expect(readDocumentCard(output)).toMatchObject({
      heroes: [{src: "https://example.org/leaf.jpg", alt: "A leaf"}],
      miniature: thumbnail,
    })
    expect(output.match(/property="schema:thumbnailUrl"/g)).toHaveLength(1)
  })

  it("falls back to the SVG when capture rejects or returns an invalid image", async () => {
    const doc = parse(saved)
    for(const capture of [async () => { throw new Error("capture failed") }, async () => "data:,"]) {
      expect(readDocumentCard(await withDocumentCard(saved, doc, capture)).miniature).toBe(svgDataURL(documentMiniature(doc)))
    }
  })

  it("cancels a stalled capture and falls back to the SVG", async () => {
    vi.useFakeTimers()
    let active: AbortSignal | undefined
    try {
      const output = withDocumentCard(saved, parse(saved), signal => {
        active = signal
        return new Promise(() => {})
      })
      await vi.advanceTimersByTimeAsync(5000)
      expect(active?.aborted).toBe(true)
      expect(readDocumentCard(await output).miniature).toMatch(/^data:image\/svg\+xml,/)
    }
    finally { vi.useRealTimers() }
  })
})
