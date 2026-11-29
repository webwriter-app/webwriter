/** Edit: allow learners to move the map and zoom in on Aachen. Use: drag the map around the old town. */
/** Right-to-left languages mirror the document. Its scrollbar moves to the left, so the viewport grows by two pixels to keep the crop inside it. */
const rightToLeft = lang => { const locale = new Intl.Locale(lang); return (locale.getTextInfo?.() ?? locale.textInfo)?.direction === "rtl" }
const zoomIn = `element => element.localName === "a" && element.classList.contains("leaflet-control-zoom-in")`
const mapArea = `element => element.getAttribute("part") === "map"`
/** The editor take frames the toolbox above the map, the preview take the map alone. The preview's header puts its widget lower. */
const inEditor = widget => widget.y < 180
/** Where the edit take leaves the pointer, relative to the crop, so the use take continues there. */
let handoff

export default ({lang}) => ({
  package: "@webwriter/map", version: "3.0.1", snippet: "snippets/Example-Location.html", tag: "webwriter-map",
  // A square map; the vector tiles load from the network, so give them time before recording.
  width: rightToLeft(lang) ? 432 : 430, style: `webwriter-map::part(map) {height: 365px !important}${rightToLeft(lang) ? " :root {direction: rtl}" : ""}`, settle: 5000,
  markup: html => rightToLeft(lang) ? html.replace(/<webwriter-map\b/, '<webwriter-map dir="rtl"') : html,
  // In right-to-left documents the scrollbar moves to the left and the column with it; the crop moves back a little so it stays inside the viewport.
  crop: widget => (region => rightToLeft(lang) ? {...region, x: region.x - 8} : region)(inEditor(widget) ? {x: widget.x, y: widget.y, width: widget.width, height: 365} : widget),
  async edit({at, mouse, locate, clip, t}) {
    const movement = await locate(`element => element.localName === "sl-details" && element.getAttribute("summary") === ${JSON.stringify(t("Movement"))}`)
    await mouse.place(clip.x + clip.width * .62, clip.y + clip.height * .78)
    // The section's title and the switch sit at the start of the line, which is the right edge in right-to-left text.
    const start = (box, inset) => rightToLeft(lang) ? box.left + box.width - inset : box.left + inset
    await at(450); await mouse.move(start(movement, 70), movement.top + 29, 450)
    await at(950); await mouse.click()
    await at(1250)
    const toggle = await locate(`element => element.localName === "sl-switch"`)
    await mouse.move(start(toggle, 14), toggle.y, 300)
    await at(1600); await mouse.click()
    await at(1850)
    const zoom = await locate(zoomIn)
    await mouse.move(zoom.x, zoom.y, 450)
    await at(2400); await mouse.click()
    await at(2650)
    const map = await locate(mapArea)
    await mouse.move(map.x + 40, Math.min(map.top + 150, clip.y + clip.height - 40), 500)
    handoff = {x: mouse.position.x - clip.x, y: mouse.position.y - clip.y}
  },
  async use({at, mouse, locate, clip}) {
    await mouse.place(clip.x + handoff.x, clip.y + handoff.y)
    const map = await locate(mapArea)
    // Drag the map, which learners may do now; one gesture keeps the detailed video small.
    await at(600); await mouse.move(map.x - 30, map.y - 20, 500)
    await at(1200); await mouse.down()
    await mouse.move(map.x + 50, map.y + 40, 1300, t => [0, -Math.sin(Math.PI * t) * 12])
    await at(2600); await mouse.up()
    await at(2900); await mouse.move(map.x + 75, map.y + 85, 600)
  },
})
