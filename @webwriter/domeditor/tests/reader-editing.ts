import {DOMEditor} from "../src/domeditor"
import {DomEditorToolbox} from "../src/components/toolbox"
import {writeDistributionConfig} from "../src/distribution-dom"
import {emptyDistributionConfig} from "../src/distribution.js"
import {mountDistributionReader, type DistributionReaderContext} from "../src/distribution-reader"
import {elementAttributeState} from "../src/element-attributes"
import {insertionMenuItems} from "../src/insertion"
import {mediaDefaultHTML} from "../src/media"
import {$, pathFromNode} from "../src/utility"
import {glyph} from "./selection-gestures"

const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
const assert = (condition: unknown, message: string) => { if(!condition) throw new Error(message) }

// Keep this list tied to the insertion menu, including non-text elements.
// The editable root of a figure is deliberately distinct from its caption.
const samples: Record<string, string> = {
  p: "<p>Text</p>", hr: "<hr>", blockquote: "<blockquote><p>Quote</p></blockquote>",
  details: "<details open><summary>Title</summary><p>Text</p></details>",
  table: "<table><tbody><tr><td>Cell</td><td>Next</td></tr></tbody></table>",
  figure: '<figure><p style="background-color: yellow">Body</p><figcaption>Caption</figcaption></figure>',
  svg: '<svg viewBox="0 0 640 300"></svg>',
  math: '<math display="block"><mrow><mi>x</mi></mrow></math>',
  ...Object.fromEntries(["ul", "ol"].map(tag => [tag, `<${tag}><li>First</li><li>Second</li></${tag}>`])),
  ...Object.fromEntries((["picture", "audio", "video", "iframe"] as const).map(tag => [tag, mediaDefaultHTML(tag)])),
  ...Object.fromEntries([1, 2, 3, 4, 5, 6].map(level => [`h${level}`, `<h${level}>Heading</h${level}>`])),
}

async function startReader(edit = true) {
  writeDistributionConfig(document.body, {...emptyDistributionConfig(), permissions: edit ? ["edit", "style"] : []})
  const ready = new Promise<void>(resolve => window.addEventListener("webwriter-distribution-ready", () => resolve(), {once: true}))
  const reader = mountDistributionReader(document)!
  let timer: ReturnType<typeof setTimeout>
  try {
    await Promise.race([ready, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Reader failed to start: " + reader.controls.parentElement?.textContent)), 6000)
    })])
    return reader
  }
  catch(error) { reader?.destroy(); throw error }
  finally { clearTimeout(timer!) }
}

/** Run the same preset through the real authoring and reader Edit panes.
 * Wait for DOM validation before comparing, since rejected mutations roll back. */
export async function checkReaderBuiltins() {
  const tags = insertionMenuItems.flatMap(item => item.tag ? [item.tag] : [])
  const authorStyles = new Map<string, string>()
  const id = document.documentElement.id
  for(const mode of ["author", "reader"]) {
    document.getSelection()?.removeAllRanges()
    document.body.replaceChildren()
    document.documentElement.id = crypto.randomUUID()
    for(const tag of tags) {
      assert(samples[tag], `Missing built-in editing example for ${tag}`)
      document.body.insertAdjacentHTML("beforeend", samples[tag])
      document.body.lastElementChild!.id = "test-" + tag
    }
    const locked = document.createElement("p")
    locked.textContent = "Protected text"
    document.body.append(locked)
    let reader: DistributionReaderContext | undefined
    if(mode === "reader") {
      writeDistributionConfig(locked, emptyDistributionConfig())
      reader = await startReader()
    }
    const editor = reader ? reader.editor! : new DOMEditor()
    const {selection, manipulation} = editor.features
    const author = reader ? null : new DomEditorToolbox()
    if(author) {
      author.activeTool = author.activeMenu = "Edit"
      author.addEventListener("element-style-change", event => {
        const {styles, boxPreset} = (event as CustomEvent).detail
        manipulation.actions.setStyle({type: "setStyle", styles, boxPreset, topLevel: true})
      })
      editor.addAppendix(author)
    }
    const host = author ?? editor.appendix.querySelector<HTMLElement>("dom-editor-reader-toolbox")!
    try {
      for(const paragraph of [document.getElementById("test-p")!, locked]) {
        paragraph.dispatchEvent(new PointerEvent("pointerover", {bubbles: true, pointerType: "mouse"}))
        await frame()
        const hover = selection.hoverCaret!
        assert(hover.matches('[part~="hover-caret-native"]') && getComputedStyle(hover).outlineStyle === (reader ? "none" : "dotted"),
          `${mode} showed the wrong hover outline on ${paragraph.textContent}`)
        paragraph.dispatchEvent(new PointerEvent("pointerout", {bubbles: true, pointerType: "mouse"}))
      }
      for(const tag of tags) {
        const target = document.getElementById("test-" + tag) as HTMLElement
        // A middle click explicitly selects even a transparent quote wrapper.
        $.selectExactElement(target)
        selection.processSelection()
        editor.postSelectionPath()
        if(author) {
          author.elementAttributes = elementAttributeState(target, pathFromNode(document.body, target)!)
          author.elementStyle = manipulation.actions.getStyleState({type: "getStyleState", topLevel: true})
        }
        await frame()
        if(tag === "p" || tag === "picture") {
          const caption = editor.features.transformation.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-caption")!
          assert(caption.hidden === Boolean(reader), `${mode} ${tag} showed the wrong figure conversion affordance`)
        }
        if(reader) {
          assert(!host.hidden, `${tag} missing reader toolbox`)
          host.shadowRoot!.querySelector<HTMLButtonElement>("header button[aria-expanded=false]")?.click()
          await frame()
        }
        const gallery = host.shadowRoot!.querySelector("element-style-editor[show-presets]")
        const preset = gallery?.shadowRoot?.querySelector<HTMLButtonElement>(".style-gallery button:nth-child(3)")
        assert(preset && !preset.disabled, `${mode} ${tag} is missing the preset gallery`)
        const before = target.style.cssText
        preset!.click()
        await frame()
        assert(target.isConnected && target.style.backgroundColor,
          `${mode} did not style ${tag}: ${target.outerHTML}, active drawer ${host.shadowRoot!.querySelector("[data-specialized]")?.getAttribute("data-specialized")}`)
        if(tag === "figure") assert(!target.querySelector("p")!.style.backgroundColor, `${mode} left the old fill over the preset`)
        if(reader) {
          assert(target.style.cssText === authorStyles.get(tag), `${tag} styles differ: ${target.style.cssText} / ${authorStyles.get(tag)}`)
          assert(!reader.allows("delete", target) && !reader.allows("move", target) && !reader.allows("insert", target), `${tag} gained structural permissions`)
        }
        else authorStyles.set(tag, target.style.cssText)
        editor.doc.undo()
        await frame()
        assert(target.isConnected && target.style.cssText === before, `${mode} failed to undo the ${tag} preset`)
        if(tag === "figure") assert(target.querySelector("p")!.style.backgroundColor === "yellow", `${mode} lost the old figure fill`)
        editor.doc.redo()
        await frame()
        assert(target.isConnected && target.style.cssText === authorStyles.get(tag), `${mode} failed to redo the ${tag} preset`)
      }
      if(reader) {
        $.move(locked.firstChild!, 1)
        selection.processSelection()
        editor.postSelectionPath()
        await frame()
        assert(host.hidden && !locked.hasAttribute("style"), "Locked paragraph retained editing controls")
        assert(!document.body.querySelector("dom-editor-reader-toolbox, element-style-editor"), "Controls entered authored HTML")
      }
    }
    finally {
      if(reader) reader.destroy()
      else editor.destroy()
      document.documentElement.id = id
    }
  }
}

export async function checkReaderMarksPosition() {
  const id = document.documentElement.id
  document.documentElement.id = crypto.randomUUID()
  document.body.innerHTML = '<p style="margin:24px 48px">First line<br><br></p>'
    + '<p style="margin:24px 48px;text-align:right"></p>'
  const reader = await startReader()
  try {
    const marks = reader.editor!.appendix.querySelector<HTMLElement>("dom-editor-reader-marks")!
    const [soft, empty] = document.querySelectorAll("p")
    for(const paragraph of [soft, empty]) {
      $.move(paragraph, paragraph === soft ? 2 : 0)
      reader.editor!.postSelectionPath()
      await frame()
      const line = (paragraph.lastElementChild ?? paragraph).getBoundingClientRect()
      const rect = marks.getBoundingClientRect()
      const x = paragraph === soft ? line.left : line.right
      assert(!marks.hidden && Math.abs(rect.left + rect.width / 2 - x) < 2,
        `Marks button missed the caret at ${x} in ${paragraph.outerHTML}`)
      assert(rect.top >= line.bottom && rect.top < line.bottom + 24, "Marks button did not follow the empty line")
    }
  }
  finally { reader.destroy(); document.documentElement.id = id }
}

/** Chromium's trusted press establishes the actual editing host. A synthetic
 * keydown alone would miss lost focus, default actions and field commits. */
export async function readerInputReplay(mode: "author" | "reader" | "local" | "locked") {
  document.getSelection()?.removeAllRanges()
  const id = document.documentElement.id
  document.documentElement.id = crypto.randomUUID()
  document.body.innerHTML = '<p>Alpha</p><h2 id="heading">Heading</h2><ul><li>First</li><li>Second</li></ul>'
    + '<table><tbody><tr><td>Cell</td><td>Next</td></tr></tbody></table><blockquote>Quote</blockquote>'
    + '<details open><summary>Title</summary><p>Detail</p></details><figure id="captioned"><p>Body</p><figcaption>Caption</figcaption></figure>'
    + '<math display="block"><mrow><mi>Alpha</mi></mrow></math>'
    + '<p id="adjacent">Editable</p><p id="locked">Untouched <input type="checkbox"></p>'
    + '<picture style="display:block;width:360px;height:200px"><img></picture>'
  const style = document.createElement("style")
  style.textContent = "body{font:18px/1.5 monospace;padding:36px 0 36px 30px}p,h2,blockquote,ul,figure,details{margin:18px 0}td{padding:10px}"
    + "#adjacent{margin-bottom:0}#locked{margin-top:0}"
  document.head.append(style)
  const locked = document.getElementById("locked")!
  if(mode === "local") for(const element of document.body.children) {
    if(element !== locked) writeDistributionConfig(element, {...emptyDistributionConfig(), permissions: ["edit", "style"]})
  }
  if(mode === "reader") writeDistributionConfig(locked, emptyDistributionConfig())
  const reader = mode === "author" ? undefined : await startReader(mode === "reader")
  const editor = reader ? reader.editor! : new DOMEditor()
  const panel = editor.appendix.querySelector<HTMLElement>("dom-editor-reader-toolbox")
  await frame()
  return {
    async point(selector: string, block: ScrollLogicalPosition = "center") {
      const element = document.querySelector(selector)!
      element.scrollIntoView({block})
      await frame()
      const rect = element.getBoundingClientRect()
      const point = element.firstChild instanceof Text ? glyph(element.firstChild, 2)
        : {clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2}
      const hit = document.elementFromPoint(point.clientX, point.clientY)
      assert(hit && (element.closest("math") ?? element).contains(hit),
        `${mode} missed ${selector} at ${point.clientY} of ${innerHeight}, hit ${editor.appendix.elementFromPoint(point.clientX, point.clientY)?.localName}`)
      return point
    },
    async checkPicture(captured: boolean) {
      await frame()
      const {media, selection, transformation} = editor.features
      const target = captured ? document.querySelector("picture") : null
      assert(selection.captureSelectedElement === target && (transformation.target ?? null) === target
        && media.placeholder.target === target && panel?.hidden === !captured,
        `${mode} failed to ${captured ? "select" : "dismiss"} the picture and its controls`)
      if(!captured) {
        assert(!reader?.selected() && document.querySelector<HTMLInputElement>("#locked input")!.checked,
          `${mode} kept the selection or prevented native activation`)
      }
    },
    async checkFormulaCapture(keyboardOpen = true) {
      await frame()
      const captured = editor.features.selection.captureSelectedElement
      assert(mode === "locked" ? !captured : captured === document.querySelector("math"), `${mode} unexpected formula capture`)
      const allowed = mode === "reader" || mode === "local"
      assert((panel?.hidden === false) === allowed, `${mode} unexpected toolbox visibility on a formula`)
      const keyboard = editor.appendix.querySelector<HTMLElement>("dom-editor-math-keyboard")
      if(!allowed) return
      assert(keyboard?.hidden === !keyboardOpen, `${mode} unexpected formula keyboard visibility`)
      if(!keyboardOpen) return
      const rect = keyboard!.shadowRoot!.querySelector("button.close")!.getBoundingClientRect()
      return {clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2}
    },
    async control(selector: string, ...nested: string[]) {
      await frame()
      let element = panel?.shadowRoot?.querySelector(selector)
      for(const child of nested) element = element?.shadowRoot?.querySelector(child)
      if(!element || panel?.hidden) throw new Error(`${mode} missing ${selector} (${
        editor.features.selection.selectedOrCapturedElement?.localName ?? "text"}, ${document.designMode}, ${
        panel?.hidden ? "hidden" : panel?.shadowRoot?.activeElement?.localName ?? "unfocused"})`)
      element.scrollIntoView({block: "nearest"})
      const rect = element.getBoundingClientRect()
      return {clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2}
    },
    async result(selector: string, after = false) {
      // Native cursor movement queues a selectionchange task independently
      // of the next animation frame.
      if(after) await new Promise<void>(resolve => setTimeout(resolve, 0))
      await frame()
      const element = document.querySelector(selector)!
      const status = reader?.controls.parentElement?.querySelector("[role=status]")?.textContent
      assert(!status?.includes("not permitted"), `${mode} rolled back ${selector}`)
      if(after && selector === "#locked") assert(!reader?.selected() && !editor.features.selection.selectedOrCapturedElement,
        `${mode} retained the previous selection in protected text`)
      if(after) assert(panel?.hidden !== false,
        `${mode} showed the toolbox during text editing in ${selector} (${editor.features.selection.selectedOrCapturedElement?.localName ?? "text"})`)
      return element.innerHTML.replace(/<\?ww-distribute [^<]+?\?>/g, "")
    },
    destroy() {
      if(reader) reader.destroy()
      else editor.destroy()
      style.remove()
      document.documentElement.id = id
    },
  }
}

/** Exercise the actual embedded runtime and IndexedDB restore in a fresh document. */
export async function checkReaderReopen() {
  const {appendSerializedAssets, readerTranslationsFor} = await import("../src/serialization")
  const source = new DOMParser().parseFromString(
    '<p>Editable</p><p id="locked">Locked</p><p>Local</p><details open><summary>Test</summary><p>Nested</p></details>'
    + '<p id="subject">Subject</p>', "text/html")
  source.documentElement.id = crypto.randomUUID()
  source.documentElement.lang = "fr"
  const copy = readerTranslationsFor("fr")!
  const [first, locked, local, nested] = source.querySelectorAll("p")
  const edit = emptyDistributionConfig()
  edit.permissions = ["edit", "style"]
  const items = [{id: "element:span", label: "Texte", html: "<span>Texte</span>"},
    {id: "element:figure", label: "Figure", html: "<figure></figure>"}]
  writeDistributionConfig(source.body, {...edit, permissions: [...edit.permissions, "insert"], add: ["element:*"], items})
  for(const target of [local, nested]) writeDistributionConfig(target, edit)
  writeDistributionConfig(locked, emptyDistributionConfig())
  appendSerializedAssets(source, [], null, {inlineLayoutRuntime: true})
  const html = "<!doctype html>" + source.documentElement.outerHTML
  const iframe = document.createElement("iframe")
  iframe.style.cssText = "width:320px;height:560px;max-width:100%"
  document.body.replaceChildren(iframe)
  const open = async () => {
    const loaded = new Promise<void>(resolve => iframe.addEventListener("load", () => resolve(), {once: true}))
    iframe.srcdoc = html
    await loaded
    const doc = iframe.contentDocument!
    const tools = () => doc.body.shadowRoot?.querySelector<HTMLElement>("dom-editor-reader-toolbox")
    const deadline = performance.now() + 6000
    while(!tools() && performance.now() < deadline) await frame()
    if(!tools()) throw new Error("Offline toolbox failed to initialize")
    const select = async (target: Element) => {
      const range = doc.createRange()
      range.selectNode(target)
      doc.getSelection()!.removeAllRanges()
      doc.getSelection()!.addRange(range)
      await frame()
      await frame()
    }
    return {doc, select, host: tools()!}
  }
  try {
    const {doc, select, host} = await open()
    const [paragraph, , own, inner] = doc.querySelectorAll("p")
    paragraph.firstChild!.textContent = "Edited"
    own.firstChild!.textContent = "Local edit"
    inner.firstChild!.textContent = "Nested edit"
    await select(paragraph)
    const button = host.shadowRoot!.querySelector<HTMLButtonElement>("header button")!
    assert(button.title === copy.Edit, "The offline toolbox lost the document language")
    button.click()
    await frame()
    await frame()
    const palette = doc.body.shadowRoot!.querySelector<HTMLElement>(".◆distribution-reader")!
    const paletteBox = palette.getBoundingClientRect()
    assert(paletteBox.height && host.getBoundingClientRect().bottom <= paletteBox.top, "Toolbox obscured the insertion palette")
    const panel = host.shadowRoot!.querySelector<HTMLElement>("#panel")!
    assert(panel.clientWidth && panel.scrollWidth <= panel.clientWidth, "Narrow toolbox overflowed horizontally")
    const gallery = host.shadowRoot!.querySelector("element-style-editor[show-presets]")!.shadowRoot!
    const next = gallery.querySelectorAll("button.gallery-page")[1]
    assert(next?.getAttribute("aria-label") === copy["Next style presets"], "The offline gallery lost its translated labels")
    gallery.querySelector<HTMLButtonElement>(".style-gallery button:nth-child(3)")!.click()
    await frame()
    const color = paragraph.style.backgroundColor
    assert(color && !first.style.backgroundColor, "Preset did not apply to the live reader")
    const subject = doc.getElementById("subject")!
    await select(subject)
    const caption = doc.body.shadowRoot!.querySelector<HTMLButtonElement>("#◆transform-overlay-caption")!
    assert(!caption.hidden, "An approved Figure was unavailable")
    caption.click()
    await frame()
    const figureId = subject.closest("figure")?.id
    assert(figureId && subject.nextElementSibling?.localName === "figcaption", "The reader rejected the approved Figure")
    const reopened = await open()
    const paragraphs = reopened.doc.querySelectorAll("p")
    assert(Array.from(paragraphs, p => p.textContent).join("|") === "Edited|Locked|Local edit|Nested edit|Subject",
      `Reopened the wrong scopes: ${reopened.doc.body.innerHTML}`)
    assert(reopened.doc.querySelector("figure > #subject")?.parentElement?.id === figureId, "Lost the figure after reopening")
    assert(paragraphs[0].style.backgroundColor === color && reopened.doc.querySelectorAll("#locked").length === 1,
      "Lost the preset or duplicated a locked paragraph")
    await reopened.select(paragraphs[3])
    assert(!reopened.host.hidden, "Could not edit the restored nested paragraph")
    await reopened.select(paragraphs[1])
    assert(reopened.host.hidden, "Restoring edits exposed the locked paragraph")
  }
  finally { iframe.remove() }
}
