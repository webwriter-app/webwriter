/** Edit: switch the page to the grid layout and add a button. Use: open the generated code and scroll to the new button. */
/** Right-to-left languages mirror the document. Its scrollbar moves to the left, so the viewport grows by two pixels to keep the crop inside it. */
const rightToLeft = lang => { const locale = new Intl.Locale(lang); return (locale.getTextInfo?.() ?? locale.textInfo)?.direction === "rtl" }
const titled = label => `element => element.localName === "button" && (element.title === ${JSON.stringify(label)} || element.getAttribute("aria-label") === ${JSON.stringify(label)})`
const codeBody = `(() => { const find = root => { for(const element of root.querySelectorAll("*")) { if(element.matches("pre.code-body")) return element; const found = element.shadowRoot && find(element.shadowRoot); if(found) return found } }; return find(document) })()`
/** Where the edit take leaves the pointer, relative to the crop, so the use take continues there. */
let handoff

/**
 * Long words set the minimum width of a grid column, and longer text needs room below it. Other languages break
 * their longest words at soft hyphens and get a slightly larger, still legible square, so the four grid columns
 * with the added button stay inside the canvas. Where the text is longer still, `clip` keeps the canvas at the
 * widget's height, so the overflowing text is cut off instead of pushing the code button out of view.
 */
const layouts = {
  en: {width: 430, height: 365, breakable: []},
  de: {width: 465, height: 400, breakable: ["Fluss·layout", "Navi·ga·tions·leis·ten"]},
  fr: {width: 465, height: 400, breakable: [], clip: true},
  nl: {width: 465, height: 400, breakable: ["navigatie·regels"], clip: true},
  es: {width: 465, height: 400, breakable: [], clip: true},
  pt: {width: 465, height: 400, breakable: ["Dispo·sição"], clip: true},
  it: {width: 465, height: 400, breakable: [], clip: true},
  ru: {width: 465, height: 400, breakable: ["Поточ·ная", "компо·новка", "выстраи·ваются", "навига·ции", "исполь·зуйте", "встроен·ную", "Кон·такты"], clip: true},
  pl: {width: 465, height: 400, breakable: ["prze·pływowy"], clip: true},
  id: {width: 465, height: 400, breakable: ["seleng·kapnya"], clip: true},
  sw: {width: 465, height: 400, breakable: ["Mpan·gilio", "mti·ririko", "Mawasi·liano"], clip: true},
  // Chinese, Japanese and Korean break between any two characters, so content-sized columns shrink to one
  // character beside the added button; equal columns keep the text in lines.
  zh: {width: 465, height: 400, breakable: [], clip: true, columns: "repeat(4, minmax(0, 1fr))"},
  // The four Japanese katakana of the heading stay together in a slightly wider first column.
  ja: {width: 465, height: 400, breakable: [], clip: true, columns: "minmax(0, 1.4fr) repeat(3, minmax(0, 1fr))"},
  ko: {width: 465, height: 400, breakable: [], clip: true, columns: "minmax(0, 1.4fr) repeat(3, minmax(0, 1fr))"},
}
/** Languages without their own entry get the larger square and the clip. */
const other = {width: 465, height: 400, breakable: [], clip: true}

export default ({lang}) => {
  const {width, height, breakable, clip, columns} = layouts[lang] ?? (lang.startsWith("en") ? layouts.en : other)
  return {
    package: "@webwriter/website-builder", version: "2.0.0", snippet: "snippets/flow-starter.html", tag: "webwriter-website-builder",
    markup: html => breakable.reduce((result, word) => result.replaceAll(word.replaceAll("·", ""), word.replaceAll("·", "\u00ad")), html)
      .replace(/"columns":"repeat\(4, 1fr\)"/, columns ? `"columns":${JSON.stringify(columns)}` : "$&")
      .replace(/<webwriter-website-builder\b/, rightToLeft(lang) ? '<webwriter-website-builder dir="rtl"' : "$&"),
  // In right-to-left documents the scrollbar moves to the left and the column with it; the crop moves back a little so it stays inside the viewport.
    crop: rightToLeft(lang) ? widget => ({...widget, x: widget.x - 8}) : undefined,
    // The builder is 850 px high by default; a square keeps the page and its controls in view.
    // Code reads left to right in every language, so its panel keeps that direction in right-to-left documents.
    width: rightToLeft(lang) ? width + 2 : width, style: `${rightToLeft(lang) ? ":root {direction: rtl} webwriter-website-builder::part(code) {direction: ltr} " : ""}webwriter-website-builder {height: ${height}px; min-height: 0}${clip ? " webwriter-website-builder::part(canvas) {min-height: 0; overflow: hidden}" : ""}`,
    async edit({at, mouse, locate, widget, clip, t}) {
      const layout = await locate(`element => element.localName === "button" && element.textContent.includes("▼")`)
      await mouse.place(widget.x + widget.width * .55, widget.y + widget.height * .62)
      await at(450); await mouse.move(layout.x, layout.y, 450)
      await at(950); await mouse.click()
      await at(1100)
      const grid = await locate(`element => element.localName === "button" && element.textContent.trim() === ${JSON.stringify(t("Grid"))}`)
      await mouse.move(grid.x, grid.y, 350)
      await at(1550); await mouse.click()
      await at(1800)
      const add = await locate(titled(t("Add component")))
      await mouse.move(add.x, add.y, 400)
      await at(2300); await mouse.click()
      await at(2450)
      const button = await locate(titled(t("Button")))
      await mouse.move(button.x, button.y, 400)
      await at(2950); await mouse.click()
      await at(3200); await mouse.move(widget.x + widget.width * .55, widget.y + widget.height * .9, 500)
      handoff = {x: mouse.position.x - clip.x, y: mouse.position.y - clip.y}
    },
    async use({at, mouse, locate, evaluate, clip, t}) {
      await mouse.place(clip.x + handoff.x, clip.y + handoff.y)
      const code = await locate(titled(t("Code")))
      await at(600); await mouse.move(code.x, code.y, 500)
      await at(1150); await mouse.click()
      await at(1500)
      const body = await locate(`element => element.matches("pre.code-body")`)
      await mouse.move(body.x + 20, body.y + 30, 500)
      // Scroll the markup to its end, where the new button is.
      await at(2200)
      const rest = await evaluate(`(pre => pre.scrollHeight - pre.clientHeight - pre.scrollTop)(${codeBody})`)
      const start = performance.now()
      for(let done = 0, progress = 0; progress < 1;) {
        progress = Math.min(1, (performance.now() - start) / 1300)
        const delta = Math.round(rest * (progress < .5 ? 2 * progress * progress : 1 - (-2 * progress + 2) ** 2 / 2) - done)
        if(delta) await mouse.wheel(0, delta)
        done += delta
        await new Promise(resolve => setTimeout(resolve, 16))
      }
      // Rest right of the closing tags at the end, off the markup of the button.
      await at(3700); await mouse.move(body.left + body.width * .45, body.top + body.height - 22, 500)
    },
  }
}
