/** Edit: type a new template strand and watch the double strand build. Use: place helicase at the fork and watch it unzip the DNA. */
const tab = label => `element => element.localName === "button" && element.classList.contains("nav-tab") && element.textContent.trim() === ${JSON.stringify(label)}`
// Shoelace labels the clear button in the document's language; its part name stays the same.
const clearStrand = `element => element.localName === "button" && element.getAttribute("part") === "clear-button"`
const helicase = name => `element => element.classList.contains("baukasten-chip") && element.title === ${JSON.stringify(name)}`
const toolkit = `element => element.classList.contains("baukasten-toolbar")`
/** Where the edit take leaves the pointer, relative to the widget, so the use take can continue there. */
const rest = widget => ({x: widget.x + widget.width * .62, y: widget.y + widget.height * .89})

/**
 * The widget's width per language. It is at least 400 px tall; at 395 px it is square and a short strand fits without panning,
 * and a slightly tighter margin than the default keeps it close to its page size. The width is pinned because the column's
 * width depends on whether the system shows classic or overlay scrollbars. Portuguese names the toolkit at such length that
 * the strip beside it is narrower than one molecule; at 435 px the molecule fits, and the widget shows whole at 88 %.
 * Vietnamese, Swahili and Tamil leave too little room as well.
 */
const standard = {viewport: 459, widget: 395, crop: widget => ({x: widget.x + widget.width / 2 - 192, y: widget.y + widget.height / 2 - 192, width: 384, height: 384})}
const wide = {viewport: 499, widget: 435, crop: widget => ({x: widget.x, y: widget.y + widget.height / 2 - widget.width / 2, width: widget.width, height: widget.width})}
const layouts = {en: standard, ...Object.fromEntries(["pt", "vi", "sw", "ta"].map(lang => [lang, wide]))}

/** Right-to-left recordings set the direction themselves: the runner sets only the document's language. */
const rtl = lang => ["ar", "fa", "ur"].includes(lang)
const direction = lang => rtl(lang) ? " html {direction: rtl}" : ""
const withDirection = (lang, tag) => html => rtl(lang) ? html.replace(`<${tag}`, `<${tag} dir="rtl"`) : html

export default ({lang}) => ({
  package: "@webwriter/dna-sim", version: "2.0.0", snippet: "snippets/dna-simulation.html", tag: "webwriter-dna-simulation",
  width: (layouts[lang] ?? layouts.en).viewport, height: 720,
  style: `webwriter-dna-simulation {width: ${(layouts[lang] ?? layouts.en).widget}px}${direction(lang)}`,
  // The widget mirrors its strands right to left but then draws the replication with detached backbones, so in
  // right-to-left documents it keeps the left-to-right reading of the 3′ → 5′ strand.
  markup: html => rtl(lang) ? html.replace("<webwriter-dna-simulation", `<webwriter-dna-simulation dir="ltr"`) : html,
  crop: (layouts[lang] ?? layouts.en).crop,
  async edit({at, mouse, keyboard, locate, widget, t}) {
    const start = rest(widget), sequence = await locate(tab(t("Sequence")))
    await mouse.place(start.x, start.y)
    await at(350); await mouse.move(sequence.x, sequence.y, 550)
    await at(950); await mouse.click()
    const clear = await locate(clearStrand)
    await at(1250); await mouse.move(clear.x, clear.y, 450)
    await at(1750); await mouse.click()
    // Each base the author types adds a base pair to the strand; five fit beside the enzyme slot.
    await at(2000); await keyboard.type("TACGG", 180)
    await at(3200); await mouse.move(start.x, start.y, 650)
  },
  async prepareUse({mouse, locate, t}) {
    await mouse.clickAt(await locate(tab(t("Toolkit"))))
    // The toolkit shuffles its molecules into a narrow strip; scroll helicase into view, as a learner would.
    // Where a long label leaves the strip room for a single chip, one scroll may not reach it; repeat until it is in view.
    const strip = await locate(toolkit)
    await mouse.place(strip.x, strip.y)
    for(let attempt = 0; attempt < 6; attempt++) {
      const chip = await locate(helicase(t("Helicase")))
      const inView = chip.left >= strip.left - 1 && chip.left + chip.width <= strip.left + strip.width + 1
      if(attempt > 0 && inView) break
      await mouse.wheel(chip.x - strip.x, 0)
      await new Promise(resolve => setTimeout(resolve, 800))
    }
    await mouse.blur()
  },
  async use({at, mouse, locate, widget, t}) {
    const start = rest(widget), chip = await locate(helicase(t("Helicase")))
    await mouse.place(start.x, start.y)
    await at(550); await mouse.move(chip.x, chip.y - 6, 500)
    await at(1100); await mouse.click()
    await at(1450); await mouse.move(start.x, start.y, 700)
  },
})
