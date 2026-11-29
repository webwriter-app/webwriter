/** Edit: create a new simulation with more berry bushes. Use: run the island at full speed and watch the creatures forage. */
const control = label => `element => element.localName === "sl-button" && element.textContent.trim() === ${JSON.stringify(label)}`
const input = label => `element => element.localName === "sl-input" && element.label === ${JSON.stringify(label)}`
/** Where the edit take leaves the pointer, relative to the widget, so the use take can continue there. */
const rest = widget => ({x: widget.x + widget.width * .7, y: widget.y + widget.height * .62})

/**
 * The 401 px widget and the "New" dialog in each language. A viewport of at most 600 px keeps the editor's compact toolbar,
 * so the dialog, which grows with the viewport, fits over the widget. In the editor, which sits higher, the square ends below
 * the dialog's buttons; in the preview it ends at the viewport.
 */
const layouts = {
  // The controls keep one row, even while running, and the widget fills the square at 99 %.
  en: {viewport: 465, widget: 401, height: 500,
    crop: widget => ({x: widget.x + widget.width / 2 - 186, y: widget.y + (widget.y < 90 ? 14.5 : -2.5), width: 372, height: 372})},
  // Longer labels wrap the controls into two rows; the 420 px widget is shown whole at 88 %, so the viewport grows with it.
  de: {viewport: 465, widget: 401, height: 552,
    crop: widget => ({x: widget.x, y: widget.y + (widget.y < 90 ? 16.75 : -1.5), width: widget.width, height: widget.height})},
  // At 401 px the Italian labels need a third row; at 411 px they keep two, and the 425 px widget shows whole at 87 %.
  it: {viewport: 475, widget: 411, height: 556,
    crop: widget => ({x: widget.x, y: widget.y + (widget.y < 90 ? 16.5 : -1.5), width: widget.width, height: widget.height})},
  // Polish "Wstrzymaj" (Pause) adds a row while the simulation runs. At 431 px the controls take one row before and two
  // while running; the square is sized for the running height, 435 px, and shows the widget whole at 85 %. The viewport is
  // only as tall as the preview's square needs, so the "New" dialog, which grows with it, keeps its buttons in the square.
  pl: {viewport: 495, widget: 431, height: 568,
    crop: widget => ({x: widget.x, y: widget.y + (widget.y < 90 ? 16.75 : -1.5), width: widget.width, height: Math.max(widget.height, 434.5)})},
  // Arabic and Thai keep one row until the longer Pause label wraps it into two while running; their square is sized for
  // the running height, so the "New" dialog's buttons and the running widget both stay inside it, as in German.
  grows: {viewport: 465, widget: 401, height: 552,
    crop: widget => ({x: widget.x, y: widget.y + (widget.y < 90 ? 16.75 : -1.5), width: widget.width, height: Math.max(widget.height, 419.5)})},
  // Swahili keeps three rows up to about 470 px, so the 452 px widget is shown whole at 81 %. Its square is wider than the
  // column's left margin allows, so it shifts right just enough to stay in the viewport, which widens to hold it.
  sw: {viewport: 500, widget: 401, height: 590,
    crop: widget => {
      const side = widget.height * 1.08 + 4, center = Math.max(widget.x + widget.width / 2, side / 2 + 1)
      return {x: center - widget.height / 2, y: widget.y + (widget.y < 90 ? 16.75 : -1.5), width: widget.height, height: widget.height}
    }},
}
/** The layout for each language, by the number of rows its control labels take at 401 px. */
const layout = lang => layouts[lang] ?? (["ar", "th"].includes(lang) ? layouts.grows
  : ["fr", "nl", "es", "pt", "ru", "tr", "id", "vi", "ja", "ko", "jv", "mr", "te", "ta"].includes(lang) ? layouts.de
    : layouts.en)

const seeds = {en: "island", de: "Insel", fr: "île", nl: "eiland", es: "isla", pt: "ilha", it: "isola", ru: "остров", pl: "wyspa",
  tr: "ada", id: "pulau", vi: "đảo", zh: "岛屿", ja: "島", ko: "섬", sw: "kisiwa", jv: "pulo", ar: "جزيرة", fa: "جزیره", ur: "جزیرہ",
  hi: "द्वीप", bn: "দ্বীপ", mr: "बेट", te: "ద్వీపం", ta: "தீவு", th: "เกาะ"}

/** Right-to-left recordings set the direction themselves: the runner sets only the document's language. */
const rtl = lang => ["ar", "fa", "ur"].includes(lang)
const direction = lang => rtl(lang) ? " html {direction: rtl}" : ""
/** Right to left, the widget sits at the column's right edge, so the viewport widens to keep its square inside. */
const rtlRoom = lang => rtl(lang) ? 24 : 0
const withDirection = (lang, tag) => html => rtl(lang) ? html.replace(`<${tag}`, `<${tag} dir="rtl"`) : html

export default ({lang}) => ({
  package: "@webwriter/evolution-sim", version: "2.0.0", snippet: "snippets/island-evolution.html", tag: "webwriter-evolution-sim",
  // The snippet's introduction and quiz stay out of view.
  // The width is pinned because the column's width depends on whether the system shows classic or overlay scrollbars.
  width: layout(lang).viewport + rtlRoom(lang), height: layout(lang).height,
  style: `body > :not(webwriter-evolution-sim) {display: none} webwriter-evolution-sim {width: ${layout(lang).widget}px}${direction(lang)}`,
  crop: layout(lang).crop,
  // The simulation's seed shows in the "New" dialog; the snippet's localization leaves its data block untranslated.
  markup: html => withDirection(lang, "webwriter-evolution-sim")(html.replace('"seed":{"locked":false,"value":"island"}', `"seed":{"locked":false,"value":"${seeds[lang] ?? seeds.en}"}`)),
  async edit({at, mouse, keyboard, locate, widget, t}) {
    const start = rest(widget), create = await locate(control(t("New")))
    await mouse.place(start.x, start.y + 60)
    await at(350); await mouse.move(create.x, create.y, 550)
    await at(950); await mouse.click()
    const seed = await locate(input(t("Seed")))
    await at(1350); await mouse.move(seed.x + 60, seed.y + 12, 450)
    await at(1850); await mouse.click()
    // Tab skips the locked world size and scrolls the number of berry bushes into view.
    await at(2050); await keyboard.press("Tab")
    await at(2350); await keyboard.press("Backspace"); await keyboard.press("Backspace")
    await at(2500); await keyboard.type("70", 140)
    // The button straddles the widget's lower edge, where the editor's resize strip would take the click;
    // aim at whichever end of the button lies farther from that edge.
    const confirm = await locate(control(t("Create"))), edge = widget.y + widget.height
    const upper = confirm.top + 8, lower = confirm.top + confirm.height - 8
    await at(2800); await mouse.move(confirm.x, Math.abs(upper - edge) >= Math.abs(lower - edge) ? upper : lower, 450)
    await at(3350); await mouse.click()
    await at(3650); await mouse.move(start.x, start.y, 600)
  },
  async use({at, mouse, locate, widget, t}) {
    const start = rest(widget), speed = await locate(control("1x")), run = await locate(control(t("Start")))
    await mouse.place(start.x, start.y)
    await at(550); await mouse.move(speed.x, speed.y, 500)
    await at(1100); await mouse.click()
    await at(1350); await mouse.click()
    await at(1550); await mouse.move(run.x, run.y, 400)
    await at(2000); await mouse.click()
    await at(2300); await mouse.move(start.x, start.y + 40, 600)
  },
})
