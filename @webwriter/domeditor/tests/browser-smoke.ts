import {setPresentationState} from "../src/presentation-state.js"
import {$} from "../src/utility"
import * as Y from "yjs"
import {DOMEditor} from "../src/domeditor"
import {sharedDOMBody} from "../src/domdoc"
import {defaultDocumentTheme} from "../src/document-themes"

type Check = {name: string, error?: string}
const checks: Check[] = []
const params = new URLSearchParams(location.search)
const filter = params.get("filter")
const check = async (name: string, run: () => void | Promise<void>) => {
  if(filter && !name.includes(filter)) return
  if(params.has("run")) void fetch("/__native-progress", {method: "POST", body: name})
  try { await run(); checks.push({name}) }
  catch(error) { checks.push({name, error: String(error)}) }
}
const assert = (condition: unknown, message: string) => { if(!condition) throw new Error(message) }
const editor = new DOMEditor()
// Geometry checks need a real paint opportunity. Report a suspended view at
// the affected step instead of hanging until the entire browser run expires.
function layoutFrame(step: string) {
  return new Promise<void>((resolve, reject) => {
    const frame = requestAnimationFrame(() => { clearTimeout(timeout); resolve() })
    const timeout = setTimeout(() => {
      cancelAnimationFrame(frame)
      reject(new Error(`No animation frame for ${step} (visibility: ${document.visibilityState})`))
    }, 10000)
  })
}

await check("native Range and Selection", () => {
  const text = document.querySelector("#baseline")!.firstChild!
  const range = document.createRange()
  range.setStart(text, 1)
  range.setEnd(text, 2)
  const selection = document.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  assert(selection.toString() === "t", `unexpected selection: ${selection}`)
})

await check("designMode editing", () => {
  assert(document.designMode === "on", `expected designMode on, got ${document.designMode}`)
  assert(document.execCommand("insertText", false, "!") , "insertText was rejected")
  assert(document.querySelector("#baseline")!.textContent === "S!art", "native editing did not change the selected text")
})

await check("native selection survives an unrelated DOM edit", () => {
  const paragraph = document.createElement("p")
  paragraph.textContent = "Hello"
  const unrelated = document.createElement("aside")
  document.body.append(paragraph, unrelated)
  const text = paragraph.firstChild!, selection = document.getSelection()!
  const previous = selection.rangeCount ? selection.getRangeAt(0).cloneRange() : undefined
  try {
    selection.setBaseAndExtent(text, 1, text, 4)
    unrelated.append(document.createElement("span"))
    assert(selection.anchorNode === text && selection.anchorOffset === 1
      && selection.focusNode === text && selection.focusOffset === 4,
    "an unrelated DOM edit moved the native selection")
    assert(document.execCommand("insertText", false, "i"), "native replacement was rejected")
    assert(paragraph.textContent === "Hio", `native replacement changed the wrong text: ${paragraph.textContent}`)
    assert(selection.isCollapsed && paragraph.contains(selection.anchorNode), "caret left the edited paragraph")
  }
  finally {
    paragraph.remove()
    unrelated.remove()
    selection.removeAllRanges()
    if(previous) selection.addRange(previous)
  }
})

await check("atomic widget editability survives serialization", () => {
  const widget = document.createElement("smoke-widget")
  widget.setAttribute("contenteditable", "false")
  widget.textContent = "Atomic"
  document.body.append(widget)
  editor.doc.syncFromDOM()
  assert(editor.doc.body.toString().includes('contenteditable="false"'), "Yjs mirror lost contenteditable=false")
  assert(editor.toHTML(true).includes('<smoke-widget contenteditable="false">Atomic</smoke-widget>'), "serialized widget lost its atomic editability")
})

await check("shadow appendix stays out of authored serialization", () => {
  const artifact = document.createElement("span")
  artifact.id = "smoke-appendix-artifact"
  artifact.textContent = "Editor UI"
  editor.appendix.append(artifact)
  assert(editor.appendix.contains(artifact), "fixture was not added to the appendix")
  assert(!editor.toHTML().includes("smoke-appendix-artifact"), "appendix artifact leaked into serialized document")
})

await check("Yjs remote updates and local undo", () => {
  const remote = new Y.Doc()
  try {
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc), "initial-sync")
    const body = sharedDOMBody(remote)
    const paragraph = body.firstChild as Y.XmlElement
    body.insert(body.length, [new Y.XmlElement("aside")])
    const aside = body.get(body.length - 1) as Y.XmlElement
    aside.insert(0, [new Y.XmlText("Remote")])
    Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(remote), "remote-client")
    assert(editor.toHTML(true).includes("Remote"), "remote Yjs update did not reach the live document")
    editor.doc.stopCapturing()
    document.querySelector("#baseline")!.textContent = "Local"
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    editor.doc.undo()
    assert(document.querySelector("#baseline")!.textContent === "S!art", "local undo did not restore the state before the local edit")
    assert(document.body.contains(document.querySelector("aside")), "undo removed remote content")
    assert(paragraph.length > 0, "remote document was not initialized")
  }
  finally { remote.destroy() }
})

await check("SVG and MathML namespaces survive serialization", () => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect")
  rect.setAttribute("width", "12")
  svg.append(rect)
  const math = document.createElementNS("http://www.w3.org/1998/Math/MathML", "math")
  const mi = document.createElementNS("http://www.w3.org/1998/Math/MathML", "mi")
  mi.textContent = "x"
  math.append(mi)
  document.body.append(svg, math)
  const parsed = new DOMParser().parseFromString(editor.toHTML(), "text/html")
  assert(parsed.querySelector("svg")?.namespaceURI === "http://www.w3.org/2000/svg", "SVG namespace changed")
  assert(parsed.querySelector("math")?.namespaceURI === "http://www.w3.org/1998/Math/MathML", "MathML namespace changed")
})

await check("document template serialization", () => {
  document.body.replaceChildren()
  const template = document.createElement("smoke-template")
  template.setAttribute("role", "document")
  template.innerHTML = "<p>Template content</p>"
  document.body.append(template)
  editor.doc.syncFromDOM()
  const parsed = new DOMParser().parseFromString(editor.toHTML(), "text/html")
  assert(parsed.body.firstElementChild?.localName === "smoke-template", "document template root was not serialized")
  assert(parsed.body.firstElementChild?.getAttribute("role") === "document", "document template role was lost")
  assert(parsed.body.textContent?.includes("Template content"), "template contents were lost")
})

await check("package migrations run in an opaque sandbox", async () => {
  const run = editor.features.migration.runner
  const source = `document.addEventListener("migrate", event => {
    let isolated = "no"
    try { parent.document.body } catch { isolated = "yes" }
    event.target.setAttribute("version", event.detail.version)
    event.target.setAttribute("isolated", isolated)
  })`
  const results = await run({packageName: "@smoke/quiz", version: "2.0.0", source, tagNames: ["smoke-quiz"],
    items: ['<smoke-quiz answer="1"></smoke-quiz>', "<smoke-quiz></smoke-quiz>"]}, 5000)
  assert(JSON.stringify(results) === JSON.stringify([
    '<smoke-quiz answer="1" version="2.0.0" isolated="yes"></smoke-quiz>',
    '<smoke-quiz version="2.0.0" isolated="yes"></smoke-quiz>',
  ]), `unexpected migration results: ${JSON.stringify(results)}`)
  const failure = await run({packageName: "@smoke/quiz", version: "2.0.0", source: "throw new Error('broken')", tagNames: ["smoke-quiz"], items: []}, 5000)
    .then(() => "resolved", error => String(error))
  assert(failure.includes("broken"), `a failing migration was not reported: ${failure}`)
  const stalled = await run({packageName: "@smoke/quiz", version: "2.0.0", source: "await new Promise(() => {})", tagNames: ["smoke-quiz"], items: []}, 300)
    .then(() => "resolved", error => String(error))
  assert(stalled.includes("timed out"), `a stalled migration did not time out: ${stalled}`)
  assert(!editor.appendix.querySelector("iframe"), "migration frames were not removed")
})

await check("package tests run in a separate frame", async () => {
  const result = await editor.features.dependency.runPackageTest(new URL("./package-test-fixture.js", location.href).href, undefined, 5000)
  assert(result.status === "failed", `unexpected test status: ${JSON.stringify(result)}`)
  assert(result.tests.map(test => test.passed).join() === "true,false", `unexpected test cases: ${JSON.stringify(result.tests)}`)
  assert(!editor.appendix.querySelector("iframe"), "the test frame was not removed")
  const missing = await editor.features.dependency.runPackageTest(new URL("./missing-test-fixture.js", location.href).href, undefined, 5000)
  assert(missing.status === "error", `a missing test module was not reported: ${JSON.stringify(missing)}`)
})

await check("native widget grouping dialog and processing instruction roundtrip", async () => {
  const [{WidgetGroupingDialog}, {defaultGroupingRules}, {writeWidgetGrouping, readWidgetGrouping}] = await Promise.all([
    import("../src/components/widget-grouping-dialog"), import("../src/widget-grouping.js"), import("../src/widget-grouping-dom"),
  ])
  const rules = {...defaultGroupingRules("browser"), method: "manual" as const,
    manualGroups: [{id: "manual", name: "Partners", members: ["ada"]}]}
  const dialog = new WidgetGroupingDialog()
  editor.appendix.append(dialog)
  try {
    const decision = dialog.show(rules, async () => ({canManage: true,
      participants: [{id: "ada", firstName: "Ada"}, {id: "lin", firstName: "Lin"}], groups: [], groupings: []}))
    await new Promise(requestAnimationFrame)
    await dialog.updateComplete
    assert(dialog.shadowRoot!.querySelector("dialog")!.open, "native grouping dialog did not open")
    const members = dialog.shadowRoot!.querySelector<HTMLSelectElement>("select[multiple]")!
    assert(members.selectedOptions.length === 1 && members.selectedOptions[0].value === "ada", "saved manual members were not preset")
    dialog.shadowRoot!.querySelector<HTMLButtonElement>("button.primary")!.click()
    const saved = await decision
    assert(saved?.manualGroups[0].members[0] === "ada", "native form submission did not save grouping")
    editor.schema.extendWidgets([{tagName: "smoke-sharing", editingConfig: {sharedData: true}}])
    const widget = document.createElement("smoke-sharing")
    document.body.append(widget)
    writeWidgetGrouping(widget, saved!)
    assert(widget.lastChild!.nodeType === Node.PROCESSING_INSTRUCTION_NODE, "grouping is not a native processing instruction")
    const exported = editor.toHTML(true)
    assert(exported.includes("<?ww-grouping "), "native instruction was lost from HTML export")
    const imported = editor.parseHTMLFragment(exported).fragment.querySelector("smoke-sharing")!
    assert(readWidgetGrouping(imported)?.manualGroups[0].name === "Partners", "grouping was not hydrated on HTML import")
  }
  finally { dialog.remove() }
})

await check("typing after deleting the initial paragraph stays in a paragraph", async () => {
  for(const mode of ["keyboard", "native", "body-text"]) {
    document.body.innerHTML = "<p></p>"
    const selection = document.getSelection()!
    if(mode === "native") {
      selection.setBaseAndExtent(document.body, 0, document.body, 1)
      assert(document.execCommand("delete"), "native deletion failed")
    }
    else {
      selection.setPosition(document.body.firstElementChild!, 0)
      document.dispatchEvent(new KeyboardEvent("keydown", {key: "Backspace", bubbles: true, cancelable: true}))
    }
    await new Promise(requestAnimationFrame)
    if(mode === "body-text") {
      const text = document.createTextNode("")
      document.body.prepend(text)
      selection.setPosition(text, 0)
    }
    assert(document.execCommand("insertText", false, "typed"), "native text insertion failed")
    assert(!Array.from(document.body.childNodes).some(node => node instanceof Text && node.data.trim()), `typing escaped the paragraph (${mode}): ${editor.toHTML(true)}`)
    assert(document.body.firstElementChild?.textContent === "typed", "typed content was lost")
    assert(document.body.firstElementChild!.contains(selection.anchorNode), "caret escaped the typed paragraph")
    assert(selection.anchorOffset === 5, "text repair moved the caret")
  }
})

// Firefox suppresses iframe navigation while the smoke page is in designMode.
editor.destroy()
await check("editor page starts with a visible document", async () => {
  const frame = document.createElement("iframe")
  frame.src = "/editor/"
  frame.style.width = "1906px"
  frame.style.height = "800px"
  frame.style.maxWidth = "none"
  document.body.append(frame)
  try {
    const deadline = Date.now() + 15000
    let host: any
    const hasParagraph = () => Array.from(host?.documentReplica?.body?.children ?? host?.editorDocument?.body?.children ?? []).some((node: any) => node.localName === "p")
    while(Date.now() < deadline) {
      host = frame.contentDocument?.querySelector("dom-editor")
      if(hasParagraph() && !host.documentFramePending) break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert(hasParagraph(), `editor document stayed empty: ${JSON.stringify({
      page: frame.contentDocument?.body?.innerHTML?.slice(0, 300),
      frameStarted: host?.frameStarted,
      shellRevision: host?.editorShellRevision,
      initializedRevision: host?.editorInitializedRevision,
      framePending: host?.documentFramePending,
      body: host?.documentReplica?.body?.textContent ?? host?.editorDocument?.body?.innerHTML,
      error: host?.fileError,
    })}`)
  }
  finally { frame.remove() }
})

await check("editor frame loads widgets with a native import map", async () => {
  const frame = document.createElement("iframe")
  frame.src = "/editor/"
  const packageName = "import-map-smoke-fixture"
  const tagName = "import-map-smoke-widget"
  const moduleURL = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`
  const script = moduleURL(`import {Widget} from "smoke-widget-base"; customElements.define("${tagName}", Widget);`)
  const pkg = {name: packageName, version: "1.0.0", label: "Fixture", authors: [], keywords: [], links: {},
    scripts: [script], styles: [], members: [{id: "widget", packageName, packageVersion: "1.0.0", exportName: "./widget",
      kind: "widget", label: "Widget", insertable: true, tagName, scriptUrl: script}]}
  const importMap = {imports: {"smoke-widget-base": moduleURL("export class Widget extends HTMLElement {}")}}
  document.body.append(frame)
  try {
    const deadline = Date.now() + 15000
    let host: any
    while(Date.now() < deadline) {
      host = frame.contentDocument?.querySelector("dom-editor")
      if(host?.frameStarted) break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert(host?.frameStarted, "the editor frame did not start")
    await host.waitForEditorWindow()
    host.packageImportMap = importMap
    host.packageImportMapPackageSetKey = host.packageSetKey([pkg])
    await host.reloadEditor([pkg])
    const result = await host.requestFrameControl("registered-tags", {tags: [tagName]})
    assert(result.tags?.includes(tagName), "the editor frame did not register the widget")
  }
  finally { frame.remove() }
})

await check("empty document starts at its paragraph", () => {
  document.body.replaceChildren()
  const fresh = new DOMEditor()
  try {
    const paragraph = document.body.firstElementChild
    const selection = document.getSelection()
    assert(paragraph?.localName === "p", `initial paragraph missing: ${document.body.innerHTML}`)
    assert(fresh.toHTML(true) === "<p></p>", `unexpected initial document: ${fresh.toHTML(true)}`)
    assert(selection?.anchorNode === paragraph, `selection starts at ${selection?.anchorNode?.nodeName}`)
    assert(paragraph!.getBoundingClientRect().height > 0, "initial paragraph has no visible box")
  }
  finally { fresh.destroy() }
})
await check("document frames align with text through selection and scrolling", async () => {
  document.body.innerHTML = '<details open style="height:140px;overflow:auto"><summary>Nested content</summary><p>Frame alignment</p><p>Hover alignment</p><p style="height:300px">Below</p></details>'
  const theme = document.createElement("style")
  theme.textContent = defaultDocumentTheme.source
  document.head.append(theme)
  const fresh = new DOMEditor()
  try {
    const paragraph = document.querySelector("details p") as HTMLElement
    await layoutFrame("initial paragraph layout")
    fresh.features.transformation.startTransform(paragraph)
    const frame = fresh.features.transformation.overlay
    for(const gutter of ["stable both-edges", "auto"]) {
      document.documentElement.style.scrollbarGutter = gutter
      fresh.features.transformation.updateInfo()
      const target = paragraph.getBoundingClientRect(), actual = frame.getBoundingClientRect()
      const textRange = document.createRange()
      textRange.setStart(paragraph.firstChild!, 0)
      textRange.setEnd(paragraph.firstChild!, 1)
      const text = textRange.getBoundingClientRect()
      assert(Math.abs(target.left - actual.left) < 2 && Math.abs(target.right - actual.right) < 2
        && text.left >= actual.left - 2,
        `frame offset: ${JSON.stringify({target: target.toJSON(), actual: actual.toJSON(), text: text.toJSON(), gutter,
          anchor: getComputedStyle(paragraph).getPropertyValue("anchor-name"), control: getComputedStyle(frame).getPropertyValue("position-anchor"),
          supports: CSS.supports("width", "anchor-size(width)"), display: getComputedStyle(frame).display})}`)
    }
    fresh.features.selection.selectElement(paragraph)
    const selectionFrame = fresh.features.selection.selectionCaret
    assert(selectionFrame, "selected paragraph has no selection frame")
    const target = paragraph.getBoundingClientRect(), selected = selectionFrame!.getBoundingClientRect()
    assert(Math.abs(target.left - selected.left) < 2,
      `selection frame offset: ${JSON.stringify({target: target.toJSON(), selected: selected.toJSON()})}`)
    paragraph.dispatchEvent(new PointerEvent("pointerover", {bubbles: true, composed: true}))
    const hoverFrame = fresh.features.selection.hoverCaret
    assert(hoverFrame && getComputedStyle(hoverFrame).display === "none", "selected paragraph has a duplicate hover outline")
    const neighbor = paragraph.nextElementSibling!
    setPresentationState(neighbor, "element-hovered")
    neighbor.dispatchEvent(new PointerEvent("pointerover", {bubbles: true, composed: true}))
    await layoutFrame("hover outline")
    const neighborBox = neighbor.getBoundingClientRect()
    const hovered = hoverFrame!.getBoundingClientRect()
    assert(Math.abs(neighborBox.left - hovered.left) < 2 && Math.abs(neighborBox.top - hovered.top) < 2,
      `hover frame offset: ${JSON.stringify({target: neighborBox.toJSON(), hovered: hovered.toJSON()})}`)
    const scroller = paragraph.parentElement!
    scroller.scrollTop = 16
    await layoutFrame("nested scroll")
    await layoutFrame("outline refresh after scrolling")
    const moved = paragraph.getBoundingClientRect()
    assert(Math.abs(target.top - moved.top - 16) < 2, "the test paragraph did not scroll")
    for(const [outline, box] of [[frame, moved], [selectionFrame!, moved], [hoverFrame!, neighbor.getBoundingClientRect()]] as const) {
      const rect = outline.getBoundingClientRect()
      assert((["left", "top", "width", "height"] as const).every(k => Math.abs(rect[k] - box[k]) < 2),
        `outline did not follow the scrolled paragraph: ${JSON.stringify({part: outline.getAttribute("part"), rect, box,
          visibility: document.visibilityState, focused: document.hasFocus(), selected: $.selectedElement?.localName})}`)
    }
  }
  finally { fresh.destroy(); theme.remove(); document.documentElement.style.removeProperty("scrollbar-gutter") }
})
await check("permission controls follow the selection and fit either viewport edge", async () => {
  document.body.innerHTML = "<p>Permissions target</p>"
  const theme = document.createElement("style")
  theme.textContent = defaultDocumentTheme.source
  document.head.append(theme)
  const fresh = new DOMEditor()
  try {
    const paragraph = document.querySelector("p")!
    paragraph.style.cssText = "position:fixed;top:80px;left:120px;right:120px;width:auto;min-width:0;max-width:none;margin:0"
    await layoutFrame("permissions target")
    fresh.features.selection.selectElement(paragraph)
    await layoutFrame("permissions toggle")
    const toggle = fresh.appendix.querySelector<HTMLButtonElement>('[part~="transform-overlay-permissions"]')!
    assert(toggle?.parentElement === fresh.features.transformation.overlay,
      `missing permissions toggle for ${$.selectedElement?.localName} with transform target ${fresh.features.transformation.target?.localName}`)
    const target = paragraph.getBoundingClientRect(), actual = toggle.getBoundingClientRect()
    assert(Math.abs(actual.left + actual.width / 2 - target.left) < 2
      && Math.abs(actual.top + actual.height / 2 - (target.top - 3)) < 2, "permissions toggle left the top-left corner")
    toggle.click()
    const panel = fresh.appendix.querySelector<HTMLElement>('[part~="distribution-permission-buttons"]')!
    const checkPlacement = async (left: number, right: number, side: "left" | "right" | "below" | "above", columns: number, top = 80) => {
      Object.assign(paragraph.style, {left: left + "px", right: right + "px", top: top + "px"})
      // Let the mutation observer queue the measured fallback before this frame.
      await Promise.resolve()
      await layoutFrame("permissions placement")
      const item = paragraph.getBoundingClientRect(), box = panel.getBoundingClientRect()
      assert(box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight,
        `permissions extend outside the viewport: ${JSON.stringify({item, box, innerWidth, innerHeight})}`)
      const placed = {left: box.right <= item.left, right: box.left >= item.right, below: box.top >= item.bottom, above: box.bottom <= item.top}
      assert(placed[side], `expected permissions ${side} of the element: ${JSON.stringify({item, box})}`)
      const buttons = Array.from(panel.shadowRoot!.querySelectorAll(".permissions > button"))
      const rects = buttons.map(button => button.getBoundingClientRect())
      assert(rects.length === 6 && buttons[0].matches(".grouping") && new Set(rects.map(rect => rect.left)).size === columns,
        `expected permissions and grouping in ${columns} columns`)
      assert(rects.slice(1).every(rect => rect.top > rects[0].top), "grouping must be the top hexagon")
      if((side === "left" || side === "right") && top === 80) {
        const hexagonTop = rects[0].top + (columns === 2 ? 0 : 1)
        assert(Math.abs(hexagonTop - (item.top - 3)) < 1, "the grouping hexagon must align with the dotted frame")
        if(side === "left") {
          const lock = toggle.getBoundingClientRect()
          assert(Math.abs(item.left - rects[0].right - (columns === 2 ? 7 : 9)) < 1,
            "the grouping hexagon should sit close to the lock")
          assert(fresh.appendix.elementFromPoint(lock.left + 2, lock.top + 14)?.closest("button") === toggle,
            "the transparent corner of the grouping button blocks the lock")
        }
      }
      if(columns === 2) {
        for(let index = 0; index < rects.length; index += 2) {
          const right = rects[index], left = rects[index + 1]
          assert(left.left < right.left && left.right > right.left && Math.abs(left.top - right.top - right.height / 2) < 1,
            "the right permission column must sit half a hexagon above the left")
        }
      }
      for(const [index, rect] of rects.entries()) {
        const hit = panel.shadowRoot!.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
        assert(hit?.closest("button") === buttons[index], `permission button ${index} is obstructed`)
      }
    }
    await checkPlacement(120, 120, "left", 2)
    await checkPlacement(56, 8, "left", 2)
    await checkPlacement(8, 120, "right", 2)
    await checkPlacement(8, 44, "right", 1)
    await checkPlacement(44, 8, "left", 1)
    await checkPlacement(8, 8, "below", 2)
    await checkPlacement(8, 8, "above", 2, innerHeight - 52)
    await checkPlacement(8, 44, "right", 1, innerHeight - 52)
    await checkPlacement(120, 120, "left", 2)
    fresh.features.selection.isInDragSelection = true
    fresh.features.selection.processSelection()
    assert(!toggle.isConnected && !panel.isConnected, "permission controls remain visible during a drag selection")
    fresh.features.selection.isInDragSelection = false
    fresh.features.selection.processSelection()
    assert(toggle.parentElement === fresh.features.transformation.overlay, "permissions toggle did not return with the frame")
  }
  finally { fresh.destroy(); theme.remove() }
})
await check("reader Edit matches the author toolbox for every built-in element", async () => {
  const {checkReaderBuiltins} = await import("./reader-editing")
  await checkReaderBuiltins()
})
await check("reader Edit preserves styles and private regions when reopened offline", async () => {
  const {checkReaderReopen} = await import("./reader-editing")
  await checkReaderReopen()
})
document.documentElement.dataset.nativeSmokeStatus = checks.length && checks.every(item => !item.error) ? "passed" : "failed"
if(params.has("run")) {
  await fetch("/__native-result", {
    method: "POST",
    headers: {"content-type": "application/json"},
    body: JSON.stringify({checks}),
  })
}
