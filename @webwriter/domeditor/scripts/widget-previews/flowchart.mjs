/** Edit: fill the condition's blank with "x > 0". Use: complete the Then branch with "print x". */
// What each take types into a blank, by language; the snippet's German reads "Ist ___ wahr?" and "Dann ___".
// "Dann zeige x" is as long as "Then print x", so the step does not grow into the Else step beside it.
// The Then step's left edge stays put and its monospace caption must stay within about 13 letters, or it grows
// into the Else step: "Entonces ___" and "Allora ___" leave room only for a short assignment.
const typed = {
  en: {condition: "x > 0", then: "print x"}, de: {condition: "x > 0", then: "zeige x"},
  fr: {condition: "x > 0", then: "écris x"}, nl: {condition: "x > 0", then: "toon x"}, es: {condition: "x > 0", then: "x=1"},
  pt: {condition: "x > 0", then: "exibe x"}, it: {condition: "x > 0", then: "x=1"},
  ru: {condition: "x > 0", then: "x=1"}, pl: {condition: "x > 0", then: "pisz x"}, tr: {condition: "x > 0", then: "x=1"},
  id: {condition: "x > 0", then: "cetak x"}, vi: {condition: "x > 0", then: "in x"}, zh: {condition: "x > 0", then: "输出 x"},
  ja: {condition: "x > 0", then: "x=1"}, ko: {condition: "x > 0", then: "x 출력"}, sw: {condition: "x > 0", then: "x=1"},
  jv: {condition: "x > 0", then: "x=1"},
}
// Other languages, among them the right-to-left and Indic ones, write an assignment, which reads the same everywhere.
for(const lang of ["ar", "fa", "ur", "hi", "bn", "mr", "te", "ta", "th"]) typed[lang] = {condition: "x > 0", then: "x=1"}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const canvas = `element => element.localName === "canvas" && element.getRootNode().host?.localName === "webwriter-flowchart"`
const promptInput = `element => element.localName === "input" && element.getRootNode().host?.id === "text-prompt-input"`
// The centers of the condition and the Then step in chart coordinates, as the chart draws them.
const condition = {x: 493, y: 201}, then = {x: 493, y: 332}
// Where the pointer rests between the takes, relative to the widget: right of the condition.
const rest = {x: 290, y: 235}

/** The page position of a point of the chart. */
async function chartPoint({locate, evaluate}, point) {
  const box = await locate(canvas)
  const {zoom, x, y} = await evaluate(`(({zoomLevel, canvasOffsetX, canvasOffsetY}) => ({zoom: zoomLevel, x: canvasOffsetX, y: canvasOffsetY}))(document.querySelector("webwriter-flowchart"))`)
  return {x: box.left + (point.x + x) * zoom / 100, y: box.top + (point.y + y) * zoom / 100}
}

/** The page position of the blank "___" in the open text prompt. */
async function blank({locate, evaluate}) {
  const input = await locate(promptInput)
  const offset = await evaluate(`(() => {
    const input = document.querySelector("webwriter-flowchart").shadowRoot.getElementById("text-prompt-input").shadowRoot.querySelector("input")
    const style = getComputedStyle(input), context = document.createElement("canvas").getContext("2d")
    context.font = style.font
    const before = input.value.slice(0, input.value.indexOf("___"))
    const inset = (style.direction === "rtl" ? parseFloat(style.paddingRight) : parseFloat(style.paddingLeft)) + context.measureText(before).width + context.measureText("___").width / 2
    // Right-to-left text starts at the field's right edge.
    return style.direction === "rtl" ? input.getBoundingClientRect().width - inset : inset
  })()`)
  return {x: input.left + offset, y: input.y}
}

/** Hides the node palette, which covers the lower part of the chart, and fits the chart into the canvas. */
async function fit({mouse, keyboard, locate}) {
  await mouse.clickAt(await locate(`element => element.localName === "button" && element.classList.contains("flowchart-menu-handle")`))
  await sleep(500)
  const box = await locate(canvas)
  await mouse.clickAt({x: box.left + 30, y: box.top + 70})
  await keyboard.press("0")
  await sleep(500)
  await mouse.blur()
}

/** Double-clicks a step, selects its blank and types the text that replaces it. */
async function fill(take, step, text, start) {
  const {at, mouse, keyboard} = take
  const target = await chartPoint(take, step)
  await at(start); await mouse.move(target.x, target.y, 550)
  await at(start + 650); await mouse.doubleClick()
  await sleep(450)
  const gap = await blank(take)
  await mouse.move(gap.x, gap.y, 350)
  await at(start + 1600); await mouse.doubleClick()
  // Out of the way of the text that replaces the blank.
  await mouse.move(gap.x + 16, gap.y + 34, 200)
  await at(start + 1850); await keyboard.type(text, 90)
  await at(start + 2450); await keyboard.press("Enter")
}

// Right-to-left languages set the widget's direction, as an author would; the runner sets only the language.
const rightToLeft = lang => ["ar", "fa", "ur"].includes(lang)

export default ({lang}) => ({
  package: "@webwriter/flowchart", version: "3.0.1", snippet: "snippets/If-Else.html", tag: "webwriter-flowchart",
  markup: html => rightToLeft(lang) ? html.replace(/<webwriter-flowchart\b/, '<webwriter-flowchart dir="rtl"') : html,
  width: 445, height: 760,
  // The canvas fills the crop; the resize handle below it stays out.
  crop: widget => ({x: widget.x + widget.width / 2 - 183, y: widget.y + 201 - 183, width: 366, height: 366}),
  prepareEdit: fit,
  async edit(take) {
    const {at, mouse, widget} = take
    await mouse.place(widget.x + 300, widget.y + 120)
    await fill(take, condition, (typed[lang] ?? typed.en).condition, 300)
    await at(2950); await mouse.move(widget.x + rest.x, widget.y + rest.y, 500)
  },
  prepareUse: fit,
  async use(take) {
    const {at, mouse, widget} = take
    await mouse.place(widget.x + rest.x, widget.y + rest.y)
    await fill(take, then, (typed[lang] ?? typed.en).then, 450)
    await at(3150); await mouse.move(widget.x + rest.x + 20, widget.y + rest.y + 110, 500)
  },
})
