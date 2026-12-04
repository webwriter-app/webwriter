/** Edit: draw a tiled bath into the studio and open it to the bedroom. Use: turn the finished studio in 3D. */
// Controls are found by their markup, so the scenario serves every language the widget ships.
// The plan's own coordinates, in millimetres, mapped to the page through the drawing's screen matrix.
const planPoint = (x, y) => `(() => {
  let svg
  const walk = root => { for(const element of root.querySelectorAll("*")) { if(element.matches(".floor-drawing > svg")) svg = element; if(element.shadowRoot) walk(element.shadowRoot) } }
  walk(document)
  const host = document.querySelector("webwriter-floor-plan").getBoundingClientRect()
  const point = new DOMPoint(${x}, ${y}).matrixTransform(svg.getScreenCTM())
  return {x: point.x - host.x, y: point.y - host.y}
})()`
// The widget box is in page coordinates; the drawing reports positions within the editor's frame.
const onPage = async ({evaluate, widget}, x, y) => {
  const point = await evaluate(planPoint(x, y))
  return {x: widget.x + point.x, y: widget.y + point.y}
}
const control = selector => `element => element.matches(${JSON.stringify(selector)})`

// The studio's room names are authored text in the plan source, so each language gets its own; the widget names the
// new room itself.
const roomNames = {
  de: ["Wohnen / Küche", "Schlafzimmer"],
  fr: ["Séjour / Cuisine", "Chambre"],
  nl: ["Woonkamer / Keuken", "Slaapkamer"],
  es: ["Salón / Cocina", "Dormitorio"],
  pt: ["Sala / Cozinha", "Quarto"],
  it: ["Soggiorno / Cucina", "Camera"],
  ru: ["Гостиная / Кухня", "Спальня"],
  pl: ["Salon / Kuchnia", "Sypialnia"],
  tr: ["Salon / Mutfak", "Yatak odası"],
  id: ["Ruang tamu / Dapur", "Kamar tidur"],
  vi: ["Phòng khách / Bếp", "Phòng ngủ"],
  zh: ["客厅 / 厨房", "卧室"],
  ja: ["リビング / キッチン", "寝室"],
  ko: ["거실 / 주방", "침실"],
  hi: ["बैठक / रसोई", "शयनकक्ष"],
  bn: ["বসার ঘর / রান্নাঘর", "শোবার ঘর"],
  te: ["హాల్ / వంటగది", "పడకగది"],
  ar: ["المعيشة / المطبخ", "غرفة النوم"],
  fa: ["نشیمن / آشپزخانه", "اتاق خواب"],
  ur: ["بیٹھک / باورچی خانہ", "سونے کا کمرہ"],
}
export const localizePlan = (html, lang) => {
  const [living, bedroom] = roomNames[lang] ?? []
  return living ? html.replace('label "Living / Kitchen"', `label ${JSON.stringify(living)}`).replace('label "Bedroom"', `label ${JSON.stringify(bedroom)}`) : html
}

// Widget widths at which both drawing tools share one row, measured with Floor Plan 1.0.0's labels. Wrapping them
// would make the editing widget taller than the reading one, so the two takes would differ in scale.
const widths = {de: 440, fr: 443, nl: 444, es: 421, pt: 433, it: 421, ru: 452, pl: 431, id: 424, vi: 408, bn: 410, te: 410}
const rightToLeft = lang => ["ar", "fa", "ur"].includes(lang)

export default ({lang = "en"} = {}) => {
  const width = widths[lang] ?? 401
  return {
    package: "@webwriter/floor-plan", version: "1.0.0",
    example: {file: "scripts/widget-previews/floor-plan.html", selector: "webwriter-floor-plan"},
    markup: html => localizePlan(html, lang),
    tag: "webwriter-floor-plan",
    // The window leaves room for the square crop around the widget; right-to-left pages put the scrollbar on the left.
    // Its height keeps the reading view's floating document actions, pinned to the window's bottom, below the crop.
    width: Math.max(465, Math.ceil(1.08 * Math.max(width, 403) + 4) + (rightToLeft(lang) ? 40 : 25)), height: 800,
    style: lang === "en" ? "" : `webwriter-floor-plan {inline-size: ${width}px; margin-inline: auto}${rightToLeft(lang) ? " :root {direction: rtl}" : ""}`,
    // A widget wider than tall leaves room in the square; it goes below, so the editor's bars above stay out of view.
    crop: widget => ({x: widget.x, y: widget.y + 2, width: widget.width, height: Math.max(widget.height, widget.width)}),
    // Hovering reveals the drawing tools before the take begins.
    async prepareEdit(take) {
      const rest = await onPage(take, 6900, 4700)
      await take.mouse.place(rest.x + 40, rest.y + 40)
      await take.mouse.move(rest.x, rest.y, 300)
    },
    async edit(take) {
      const {at, mouse, keyboard, locate} = take
      const addRoom = await locate(control("button[data-tool=room]"))
      await at(200); await mouse.move(addRoom.x, addRoom.y, 400)
      await at(650); await mouse.click()
      const tile = await locate(control(".floor-palette button[data-kind=tile]"))
      await at(800); await mouse.move(tile.x, tile.y, 330)
      await at(1200); await mouse.click()
      // The bath fills the corner the bedroom and the living room leave free.
      const from = await onPage(take, 4800, 3100), to = await onPage(take, 8000, 5300)
      await at(1300); await mouse.move(from.x, from.y, 330)
      await at(1680); await mouse.down()
      await mouse.move(to.x, to.y, 1000)
      await at(2750); await mouse.up()
      // A wall click previews an opening and a second click cuts it, which opens its settings.
      const door = await onPage(take, 5700, 3100)
      await at(2950); await mouse.move(door.x, door.y, 330)
      await at(3350); await mouse.click()
      await at(3700); await mouse.click()
      // Escape closes the settings once they are open; a slow machine opens them late.
      await locate(control(".floor-inspector[open]"))
      await at(4150); await keyboard.press("Escape")
      const rest = await onPage(take, 6900, 4700)
      await at(4250); await mouse.move(rest.x, rest.y, 450)
    },
    async use({at, mouse, locate, widget}) {
      await mouse.place(widget.x + widget.width * .55, widget.y + 300)
      const view3d = await locate(control(".floor-mode-switch > button:last-child"))
      await at(400); await mouse.move(view3d.x, view3d.y, 450)
      await at(900); await mouse.click()
      const start = {x: widget.x + widget.width * .62, y: widget.y + 250}
      await at(1500); await mouse.move(start.x, start.y, 450)
      await at(2000); await mouse.down()
      await mouse.move(start.x - 45, start.y + 25, 2600)
      await mouse.up()
    },
  }
}
