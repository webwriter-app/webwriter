import {DOMEditor} from "../src/domeditor"
import {DomEditorToolbox} from "../src/components/toolbox"
import {writeDistributionConfig} from "../src/distribution-dom"
import {emptyDistributionConfig} from "../src/distribution.js"
import {mountDistributionReader, type DistributionReaderContext} from "../src/distribution-reader"
import {elementAttributeState} from "../src/element-attributes"
import {insertionMenuItems} from "../src/insertion"
import {mediaDefaultHTML} from "../src/media"
import {$, pathFromNode} from "../src/utility"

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

/** Exercise the actual embedded runtime and IndexedDB restore in a fresh document. */
export async function checkReaderReopen() {
  const {appendSerializedAssets, readerTranslationsFor} = await import("../src/serialization")
  const source = new DOMParser().parseFromString(
    '<p>Editable</p><p id="locked">Locked</p><p>Local</p><details open><summary>Test</summary><p>Nested</p></details>', "text/html")
  source.documentElement.id = crypto.randomUUID()
  source.documentElement.lang = "fr"
  const copy = readerTranslationsFor("fr")!
  const [first, locked, local, nested] = source.querySelectorAll("p")
  const edit = emptyDistributionConfig()
  edit.permissions = ["edit", "style"]
  const item = {id: "element:span", label: "Texte", html: "<span>Texte</span>"}
  writeDistributionConfig(source.body, {...edit, permissions: [...edit.permissions, "insert"], add: [item.id], items: [item]})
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
    const reopened = await open()
    const paragraphs = reopened.doc.querySelectorAll("p")
    assert(Array.from(paragraphs, p => p.textContent).join("|") === "Edited|Locked|Local edit|Nested edit",
      `Reopened the wrong scopes: ${reopened.doc.body.innerHTML}`)
    assert(paragraphs[0].style.backgroundColor === color && reopened.doc.querySelectorAll("#locked").length === 1,
      "Lost the preset or duplicated a locked paragraph")
    await reopened.select(paragraphs[3])
    assert(!reopened.host.hidden, "Could not edit the restored nested paragraph")
    await reopened.select(paragraphs[1])
    assert(reopened.host.hidden, "Restoring edits exposed the locked paragraph")
  }
  finally { iframe.remove() }
}
