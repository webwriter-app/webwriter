/** Edit: drag a hotspot onto the map. Use: run the outbreak and watch the infection spread from the crowd at the hotspot. */
const token = `element => element.localName === "sl-button" && element.classList.contains("hotspot-toolbox__token")`
const canvas = `element => element.id === "simulation-canvas"`
const hotspotsSwitch = label => `element => element.localName === "sl-switch" && element.closest(".side-menu__title-row")?.textContent.includes(${JSON.stringify(label)})`
/** The map's buttons by their label in the recording's language. */
const action = label => `element => element.localName === "button" && element.getAttribute("aria-label") === ${JSON.stringify(label)}`
const mapCard = `element => element.localName === "sl-card" && element.getAttribute("part") === "map"`
const menu = `element => element.classList.contains("side-panel")`
/**
 * Where the square starts below the widget's top, and where the pointer rests between actions, per language.
 * - English and Dutch: the hotspot hint sits beside the hotspot; the square starts just above the map card, below the
 *   246 px curves card and its 12 px gap, and ends in the menu's first section. The pointer rests between map and menu.
 * - German: the hint wraps below the hotspot, so the square starts 18 px higher and ends above the menu's first heading.
 * - French, Spanish, Portuguese and Italian: the hint is wider than the card and the widget clips it, so the square ends
 *   below the hotspot and shows the lower half of the curves instead. The pointer rests beside the hotspot.
 * Other languages take the framing of the group their hint falls into, measured at this width.
 */
const besideHint = {top: 252, rest: "gap"}, wrappedHint = {top: 234, rest: "gap"}, clippedHint = {top: 117, rest: "toolbox"}
const framings = {
  ...Object.fromEntries(["en", "nl", "id", "vi", "zh", "ko", "jv", "ar", "fa", "ur", "hi", "bn", "mr", "th"].map(lang => [lang, besideHint])),
  ...Object.fromEntries(["de", "te"].map(lang => [lang, wrappedHint])),
  ...Object.fromEntries(["fr", "es", "pt", "it", "ru", "pl", "tr", "ja", "sw", "ta"].map(lang => [lang, clippedHint])),
}
const rest = async (locate, framing) => {
  const card = await locate(mapCard)
  if(framing.rest === "toolbox") return {x: card.left + card.width * .62, y: (await locate(token)).y}
  const panel = await locate(menu)
  return {x: card.x, y: (card.top + card.height + panel.top) / 2}
}
/** The runner's blur clicks below the crop, where this widget keeps its sliders; the margin beside the widget is safe. */
const blur = async ({mouse, widget}) => { await mouse.clickAt({x: widget.x - 16, y: widget.y + 300}); await new Promise(resolve => setTimeout(resolve, 600)) }
const playLabel = `document.querySelector("webwriter-epidemic-sim").shadowRoot.querySelector(".simulation-actions__icon-button--play-pause").getAttribute("aria-label")`

/** Right-to-left recordings set the direction themselves: the runner sets only the document's language. */
const rtl = lang => ["ar", "fa", "ur"].includes(lang)
const direction = lang => rtl(lang) ? " html {direction: rtl}" : ""
/** Right to left, the widget sits at the column's right edge, so the viewport widens to keep its square inside. */
const rtlRoom = lang => rtl(lang) ? 24 : 0
const withDirection = (lang, tag) => html => rtl(lang) ? html.replace(`<${tag}`, `<${tag} dir="rtl"`) : html

export default ({lang}) => {
  const framing = framings[lang] ?? framings.en
  return {
  package: "@webwriter/epidemic-sim", version: "2.0.1", snippet: "snippets/corona-verlauf.html", tag: "webwriter-epidemic-sim",
  // The snippet's German introduction stays out of view; the widget stacks curves, map and controls at this width,
  // which is pinned because the column's width depends on whether the system shows classic or overlay scrollbars.
  width: 425 + rtlRoom(lang), height: 1000, style: "body > :not(webwriter-epidemic-sim) {display: none} webwriter-epidemic-sim {width: 361px}" + direction(lang),
  markup: withDirection(lang, "webwriter-epidemic-sim"),
  crop: widget => ({x: widget.x, y: widget.y + framing.top + 200 - 180.5, width: 361, height: 361}),
  async prepareEdit(take) {
    // Learners and authors switch hotspots on in the widget's own menu; the switch sits below the crop.
    const {t} = take
    await take.mouse.clickAt(await take.locate(hotspotsSwitch(t("Hotspots"))))
    // A paused crowd keeps the placement easy to follow.
    if(await take.evaluate(playLabel) === t("Pause")) await take.mouse.clickAt(await take.locate(action(t("Pause"))))
    await blur(take)
  },
  async edit({at, mouse, keyboard, locate}) {
    const chip = await locate(token), map = await locate(canvas), {x, y} = await rest(locate, framing)
    await mouse.place(map.left + map.width * .85, y)
    await at(400); await mouse.move(chip.x, chip.y, 650)
    await at(1150); await mouse.down()
    await mouse.move(map.left + map.width * .62, map.top + map.height * .42, 1100, t => [0, -Math.sin(Math.PI * t) * 30])
    await at(2450); await mouse.up()
    // Escape ends placing, so the toolbox shows its resting hint again.
    await at(2650); await keyboard.press("Escape")
    await at(2750); await mouse.move(x, y, 650)
  },
  async prepareUse(take) {
    // Restart the outbreak and pause it after a few days, so the learner's run shows it spreading around the hotspot.
    const {t} = take
    await take.mouse.clickAt(await take.locate(action(t("Reset simulation"))))
    if(await take.evaluate(playLabel) === t("Start")) await take.mouse.clickAt(await take.locate(action(t("Start"))))
    await new Promise(resolve => setTimeout(resolve, 3500))
    await take.mouse.clickAt(await take.locate(action(t("Pause"))))
    await blur(take)
  },
  async use({at, mouse, locate, t}) {
    const start = await locate(action(t("Start"))), {x, y} = await rest(locate, framing)
    await mouse.place(x, y)
    await at(550); await mouse.move(start.x, start.y, 550)
    await at(1200); await mouse.click()
    // Off the play button, without leaving the square.
    const after = framing.rest === "toolbox" ? {x: x + 40, y} : {x: x - 40, y: y + 20}
    await at(1500); await mouse.move(after.x, after.y, 600)
  },
}
}
