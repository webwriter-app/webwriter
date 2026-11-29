/** Edit: drag a "rotate by" block into the forever loop and set 30 degrees. Use: start the program and watch the bear spin. */
/** Right-to-left languages mirror the document. Its scrollbar moves to the left, so the viewport grows by two pixels to keep the crop inside it. */
const rightToLeft = lang => { const locale = new Intl.Locale(lang); return (locale.getTextInfo?.() ?? locale.textInfo)?.direction === "rtl" }
const ownText = `element => [...element.querySelectorAll("text")].filter(text => text.closest("g[data-id]") === element).map(text => text.textContent).join(" ").replace(/\\s+/g, " ")`
/** The own outline of a block, without the blocks nested in it. */
const block = (area, test) => `element => element.localName === "path" && element.classList.contains("blocklyPath") && !!element.parentElement?.matches("${area} g.blocklyDraggable[data-id]") && (${test})((${ownText})(element.parentElement))`
/** The number of the placed "rotate by" block, which sits in a shadow block nested in it. */
const rotateDegrees = rotate => `element => element.localName === "text" && element.textContent.trim() === "0" && !!element.closest(".blocklyBlockCanvas") && !element.closest(".blocklyFlyout") && (block => !!block && (${ownText})(block).includes(${JSON.stringify(rotate)}))(element.closest("g[data-id]")?.parentElement?.closest("g[data-id]"))`
/** The current number of the placed "rotate by" block. */
const rotateValue = rotate => `(() => { const own = ${ownText}; const walk = root => { for(const text of root.querySelectorAll(".blocklyBlockCanvas text")) { if(text.closest(".blocklyFlyout")) continue; const block = text.closest("g[data-id]")?.parentElement?.closest("g[data-id]"); if(block && own(block).includes(${JSON.stringify(rotate)}) && /^\\d+$/.test(text.textContent.trim())) return text.textContent.trim() } for(const element of root.querySelectorAll("*")) { const found = element.shadowRoot && walk(element.shadowRoot); if(found) return found } }; return walk(document) ?? null })()`
/** A block's own words in the recording's language: the text of its message before the first input, or after it where the input comes first. */
const words = (t, message) => t(message).split("%1").map(part => part.trim()).find(Boolean)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const tooltipShown = `(() => { const find = root => { for(const element of root.querySelectorAll("*")) { if(element.classList.contains("blocklyTooltipDiv")) return element; const found = element.shadowRoot && find(element.shadowRoot); if(found) return found } }; const tip = find(document); return !!tip && getComputedStyle(tip).display !== "none" && tip.getBoundingClientRect().width > 0 })()`
/** The editor take frames the program, the preview take the end of the program above the stage. */
const inEditor = widget => widget.y < 180
/** Where the edit take leaves the pointer, relative to the crop, so the use take continues there. */
let handoff

/** Drags the empty workspace by `dy` pixels, next to a block that has room on its right. */
async function panWorkspace({mouse, locate}, beside, dy) {
  const anchor = await locate(block(".blocklyBlockCanvas", `text => text.includes(${JSON.stringify(beside)})`))
  // Longer labels make the block wider; stay left of the workspace's scrollbar.
  const area = await locate(`element => element.classList?.contains("blocklyMainBackground")`)
  const from = {x: Math.min(anchor.left + anchor.width + 40, area.left + area.width - 36), y: anchor.y}
  await mouse.move(from.x, from.y, 200)
  await mouse.down()
  await mouse.move(from.x, from.y + Math.sign(dy) * 12, 80)
  await mouse.move(from.x, from.y + dy, 300)
  await mouse.up()
  await sleep(400)
}

export default ({lang}) => ({
  package: "@webwriter/block-based-code", version: "2.0.0", snippet: "snippets/dvd.html", tag: "webwriter-block-based-code",
  // Below 560 px the program and the stage are stacked; the tall viewport keeps the stage of the preview in view.
  width: rightToLeft(lang) ? 432 : 430, height: 980, settle: 2500, style: rightToLeft(lang) ? ":root {direction: rtl}" : "",
  markup: html => rightToLeft(lang) ? html.replace(/<webwriter-block-based-code\b/, '<webwriter-block-based-code dir="rtl"') : html,
  crop: widget => inEditor(widget)
    ? {x: widget.x - (rightToLeft(lang) ? 8 : 0), y: widget.y + 6, width: widget.width, height: 365}
    : {x: widget.x - (rightToLeft(lang) ? 8 : 0), y: widget.y + 344, width: widget.width, height: 368},
  async prepareEdit(take) {
    // Bring the forever loop up so the inserted block stays in view.
    await panWorkspace(take, "ySpeed", -100)
    // Rest on empty workspace, clear of the zoom buttons and their tooltips.
    await take.mouse.move(take.clip.x + take.clip.width * .8, take.clip.y + take.clip.height * .4, 200)
    await sleep(900)
    // Longer labels can put a block under that point; then rest in the empty middle of the editor's toolbar.
    if(await take.evaluate(tooltipShown)) {
      await take.mouse.move(take.clip.x + take.clip.width * .5, take.clip.y + 22, 200)
      await sleep(900)
    }
  },
  async edit({at, mouse, keyboard, locate, evaluate, clip, t}) {
    const rotateBy = words(t, "rotate by %1 degrees")
    const motions = await locate(`element => element.childElementCount === 0 && element.textContent.trim() === ${JSON.stringify(t("Motions"))}`)
    await at(450); await mouse.move(motions.x, motions.y, 450)
    await at(950); await mouse.click()
    await at(1200)
    const rotate = await locate(block(".blocklyFlyout", `text => text.includes(${JSON.stringify(rotateBy)})`))
    const forever = await locate(block(".blocklyBlockCanvas", `text => text.trim() === ${JSON.stringify(t("forever"))}`))
    await mouse.move(rotate.left + 12, rotate.top + 12, 350)
    await at(1600); await mouse.down()
    await mouse.move(rotate.left + 30, rotate.top + 20, 100)
    // Into the loop's first statement slot, above "set x … and y …".
    await mouse.move(forever.left + 28, forever.top + 52, 650, t => [0, -Math.sin(Math.PI * t) * 20])
    await at(2500); await mouse.up()
    // The dropped block settles into the loop before its number field can be clicked.
    await at(2700)
    let degrees = await locate(rotateDegrees(rotateBy))
    for(let attempt = 0; attempt < 5; attempt++) {
      await sleep(80)
      const next = await locate(rotateDegrees(rotateBy))
      if(Math.abs(next.x - degrees.x) < 1 && Math.abs(next.y - degrees.y) < 1) break
      degrees = next
    }
    await mouse.move(degrees.x, degrees.y, 300)
    await at(3150); await mouse.click()
    await at(3300); await keyboard.type("30", 130)
    await at(3650); await keyboard.press("Enter")
    // A click that landed while Blockly was still busy leaves the field closed; try once more.
    if(await evaluate(rotateValue(rotateBy)) !== "30") {
      await sleep(150)
      degrees = await locate(rotateDegrees(rotateBy))
      await mouse.move(degrees.x, degrees.y, 150)
      await mouse.click()
      await sleep(150)
      await keyboard.type("30", 90)
      await keyboard.press("Enter")
    }
    await at(3850); await mouse.move(clip.x + clip.width * .8, degrees.y + 70, 500)
    handoff = {x: mouse.position.x - clip.x, y: mouse.position.y - clip.y}
  },
  async prepareUse(take) {
    const {locate, clip, t} = take
    // Show the new block in the strip of the program above the stage; a drag can fall short, so check and repeat.
    for(let attempt = 0; attempt < 3; attempt++) {
      const rotate = await locate(block(".blocklyBlockCanvas", `text => text.includes(${JSON.stringify(words(t, "rotate by %1 degrees"))})`))
      const dy = Math.round(clip.y + 14 - rotate.top)
      if(Math.abs(dy) < 4) break
      await panWorkspace(take, "ySpeed", dy)
    }
  },
  async use({at, mouse, locate, clip, t}) {
    await mouse.place(clip.x + handoff.x, clip.y + handoff.y)
    const start = await locate(`element => element.localName === "webwriter-blocks-toolbar-button" && element.getAttribute("label") === ${JSON.stringify(t("Start Execution"))}`)
    await at(600); await mouse.move(start.x, start.y, 500)
    await at(1150); await mouse.click()
    // Leave the button so its tooltip closes while the program runs.
    await at(1350); await mouse.move(clip.x + clip.width * .82, clip.y + clip.height * .9, 600)
  },
})
