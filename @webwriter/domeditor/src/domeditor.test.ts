// @vitest-environment happy-dom
import {clearPresentationState, hasPresentationState, resolvePresentationSelector, setPresentationState} from "./presentation-state.js"
import { afterAll, beforeAll, describe, it, expect, vi } from "vitest"
import '@testing-library/jest-dom/vitest'

import { DOMEditor } from "./domeditor"
import {documentTheme} from "./document-themes"
import {editorFrameControlMessage, executeCompleteEvent, isSelectionChangeMessage, selectionChangeEvent, shapeKeyboardInputEvent, type SelectionChangeDetail} from "./editor-bridge"
import editorStyleString from "./editor.css?raw"
import {$, cloneInert, getInertDocument} from "./utility"
import * as Y from "yjs"
import {sharedDOMBody} from "./domdoc"

const hasSelector = (stylesheet: CSSStyleSheet, selector: string) =>
  Array.from(stylesheet.cssRules).some(rule =>
    (rule as CSSStyleRule).selectorText?.includes(selector) || rule.cssText.includes(selector)
  )

const hasExactSelector = (stylesheet: CSSStyleSheet, selector: string) =>
  Array.from(stylesheet.cssRules).some(rule => (rule as CSSStyleRule).selectorText === selector)

describe("document recovery serialization", () => {
  it.each(["", " <p> </p>\n<p><br></p> "])("skips an empty body even with document metadata and body attributes (%j)", async body => {
    const editor = new DOMEditor()
    const title = document.createElement("title")
    title.textContent = "Draft title"
    document.head.append(title)
    document.body.setAttribute("dir", "rtl")
    document.body.innerHTML = body
    try {
      expect(await editor.serializeRecoveryHTML()).toBeNull()
    }
    finally {
      editor.destroy()
      title.remove()
      document.body.removeAttribute("dir")
      document.body.replaceChildren()
    }
  })

  it.each([
    "<!--authored-->",
    '<custom-widget value="one"></custom-widget>',
    '<img src="data:image/png;base64,AQID">',
    '<p style="border: 1px solid black"><br></p>',
  ])("keeps authored body content without text (%s)", async body => {
    document.body.innerHTML = body
    const editor = new DOMEditor()
    try {
      expect(await editor.serializeRecoveryHTML()).not.toBeNull()
    }
    finally { editor.destroy(); document.body.replaceChildren() }
  })

  it("skips blank content and preserves comments, textless widgets, and inline media", async () => {
    document.body.innerHTML = "<p><br></p>"
    const editor = new DOMEditor()
    try {
      expect(await editor.serializeRecoveryHTML()).toBeNull()
      document.body.innerHTML = '<!--authored--><custom-widget value="one"></custom-widget><img src="data:image/png;base64,AQID"><p class="◆editor-only">Temporary</p>'
      const {html: source, assets} = (await editor.serializeRecoveryHTML())!
      expect(source).toContain("<!--authored-->")
      expect(source).toContain('<custom-widget value="one"></custom-widget>')
      expect(source).toContain("data:image/png;base64,AQID")
      expect(source).not.toContain("Temporary")
      expect(assets).toEqual([])
    }
    finally { editor.destroy(); document.body.replaceChildren() }
  })

  it("captures one binary handle for repeated local media references", async () => {
    const editor = new DOMEditor()
    try {
      const file = new File(["media"], "sample.mp4", {type: "video/mp4"})
      const url = editor.createMediaURL(file)
      expect(editor.createMediaURL(file)).toBe(url)
      document.body.innerHTML = `<video src="${url}"></video><a href="${url}" download>Copy</a>`
      const encode = vi.spyOn(editor, "blobDataURL")
      const snapshot = (await editor.serializeRecoveryHTML())!
      expect(snapshot.html).toContain(`src="${url}"`)
      expect(snapshot.assets).toEqual([{url, blob: file}])
      expect(encode).not.toHaveBeenCalled()
    }
    finally { editor.destroy(); document.body.replaceChildren() }
  })
})

describe("popup text selection styling", () => {
  it("keeps toggle text selectable with a text cursor and gives its selected text a distinct fill in the editor", () => {
    expect(editorStyleString).toMatch(/:where\(body:state\(ww-popup-editing\) \.ww-popup > button\[popovertarget\]\),\s*:where\(body:state\(ww-popup-editing\) \.ww-popup > button\[popovertarget\] \*\)\s*\{[^}]*user-select:\s*text;[^}]*cursor:\s*text;/)
    expect(editorStyleString).toMatch(/:where\(body:state\(ww-popup-editing\) \.ww-popup > button\[popovertarget\]\)::selection,\s*:where\(body:state\(ww-popup-editing\) \.ww-popup > button\[popovertarget\] \*\)::selection\s*\{[^}]*background-color:\s*#fbbf24;[^}]*color:\s*#1f2937;/)
  })
})

describe("collaborative minimum flow content", () => {
  it("keeps one default paragraph when a remote deletion and its later repair arrive separately", async () => {
    document.body.innerHTML = "<p>Last paragraph</p>"
    const first = new DOMEditor()
    first.doc.syncFromDOM()
    const initial = Y.encodeStateAsUpdate(first.doc.doc)
    const vector = Y.encodeStateVector(first.doc.doc)
    document.body.firstElementChild!.remove()
    first.doc.syncFromDOM()
    const deletion = Y.encodeStateAsUpdate(first.doc.doc, vector)
    await new Promise(resolve => setTimeout(resolve, 0))
    first.doc.syncFromDOM()
    const repaired = Y.encodeStateAsUpdate(first.doc.doc, vector)
    expect(document.body.querySelectorAll("p")).toHaveLength(1)
    first.destroy()
    document.body.replaceChildren()
    const second = new DOMEditor({initialState: {update: Array.from(initial)}})
    try {
      Y.applyUpdate(second.doc.doc, deletion, "remote")
      await new Promise(resolve => setTimeout(resolve, 0))
      second.doc.syncFromDOM()
      expect(document.body.querySelectorAll("p")).toHaveLength(1)
      Y.applyUpdate(second.doc.doc, repaired, "remote")
      await new Promise(resolve => setTimeout(resolve, 0))
      second.doc.syncFromDOM()
      expect(document.body.querySelectorAll("p")).toHaveLength(1)
      expect(second.toHTML()).not.toContain("__domeditor_minimum_repair")
    }
    finally { second.destroy(); document.body.replaceChildren() }
  })
})

describe("collaborative disclosure structure", () => {
  it.each([false, true])("serializes the authored Details default and clears temporary state on destroy (%s)", defaultOpen => {
    document.body.innerHTML = `<details${defaultOpen ? " open" : ""}><summary>Title</summary><p>Body</p></details>`
    const editor = new DOMEditor()
    const details = document.querySelector("details")!
    try {
      details.open = !defaultOpen
      expect(editor.toHTML(true)).toBe(`<details${defaultOpen ? ' open=""' : ""}><summary>Title</summary><p>Body</p></details>`)
      expect(details.open).toBe(!defaultOpen)
    }
    finally {
      editor.destroy()
      expect(details.open).toBe(defaultOpen)
      expect(details.className).not.toContain("◆details-temporary")
      document.body.replaceChildren()
    }
  })

  it("preserves missing summaries through remote updates, unrelated local input, and shared snapshot startup", async () => {
    document.body.innerHTML = '<details><summary>Title</summary><p>Body</p></details><p>Other</p>'
    const initialEditor = new DOMEditor()
    initialEditor.doc.syncFromDOM()
    const initial = Y.encodeStateAsUpdate(initialEditor.doc.doc)
    initialEditor.destroy()
    const remote = new Y.Doc()
    try {
      Y.applyUpdate(remote, initial)
      const details = sharedDOMBody(remote).get(0) as Y.XmlElement
      details.delete(0, 1)
      const removal = Y.encodeStateAsUpdate(remote)
      const updates: Uint8Array[] = []
      for(let replica = 0; replica < 2; replica++) {
        document.body.replaceChildren()
        const editor = new DOMEditor({initialState: {update: Array.from(initial)}})
        try {
          Y.applyUpdate(editor.doc.doc, removal, "remote-client")
          await new Promise(resolve => setTimeout(resolve))
          expect(document.querySelector("details > summary")).toBeNull()
          const other = document.body.lastElementChild!
          $.move(other, 0)
          other.dispatchEvent(new Event("input", {bubbles: true}))
          await new Promise(resolve => setTimeout(resolve))
          expect(document.querySelector("details > summary")).toBeNull()
          editor.doc.syncFromDOM()
          updates.push(Y.encodeStateAsUpdate(editor.doc.doc))
        }
        finally { editor.destroy() }
      }
      updates.forEach(update => Y.applyUpdate(remote, update))
      expect(sharedDOMBody(remote).toString()).not.toContain("<summary")
      document.body.replaceChildren()
      const resumed = new DOMEditor({initialState: {update: Array.from(Y.encodeStateAsUpdate(remote))}})
      try {
        await new Promise(resolve => setTimeout(resolve))
        expect(document.querySelector("details > summary")).toBeNull()
      }
      finally { resumed.destroy() }
    }
    finally { remote.destroy(); document.body.replaceChildren() }
  })
})

describe("DOMEditor stylesheets", () => {
  let editor: DOMEditor

  beforeAll(() => editor = new DOMEditor())
  afterAll(() => editor.destroy())

  it("enables heading placeholders by default", () => {
    const placeholderStylesheet = editor.features.placeholder.placeholderStylesheet

    expect(document.adoptedStyleSheets).toContain(placeholderStylesheet)
  })

  it("mounts the main-DOM stylesheet on the document", () => {
    const stylesheet = document.adoptedStyleSheets.find(sheet => hasExactSelector(sheet, "html"))

    expect(stylesheet).toBeInstanceOf(CSSStyleSheet)
    expect(document.adoptedStyleSheets).toContain(stylesheet)
    expect(hasSelector(stylesheet!, "body")).toBe(true)
    expect(hasExactSelector(stylesheet!, "#◆transform-overlay")).toBe(false)
  })

  it("installs a print rule for all appendix children except the authored content slot", () => {
    const printRules = editor.appendix.adoptedStyleSheets.flatMap(sheet => Array.from(sheet.cssRules))
      .filter((rule): rule is CSSMediaRule => rule instanceof CSSMediaRule && rule.conditionText === "print")
      .flatMap(rule => Array.from(rule.cssRules))
    const hide = printRules.find((rule): rule is CSSStyleRule =>
      rule instanceof CSSStyleRule && rule.selectorText === ":host > :not(slot:not([name]))")
    expect(hide?.style.getPropertyValue("display")).toBe("none")
    expect(hide?.style.getPropertyPriority("display")).toBe("important")
  })

  it.each([
    ['<details open><summary></summary><p></p></details>', 1],
    ['<details open><summary>Heading</summary>\n<!-- keep --><p><br></p></details>', 1],
    ['<details open><summary></summary><p><b>Body</b></p></details>', 0],
    ['<details open><summary></summary><p></p><p></p></details>', 0],
    ['<details open><summary></summary><test-widget></test-widget><p></p></details>', 0],
    ['<details open><summary><p></p></summary></details>', 0],
  ] as const)("shows the Details placeholder only in a sole empty body paragraph: %s", (html, count) => {
    const stylesheet = new CSSStyleSheet()
    stylesheet.replaceSync(editorStyleString)
    const rule = Array.from(stylesheet.cssRules).find(rule => (rule as CSSStyleRule).style?.content === '"Details"') as CSSStyleRule
    expect(rule).toBeDefined()
    const fixture = document.createElement("div")
    fixture.innerHTML = html
    expect(fixture.querySelectorAll(rule.selectorText.replace(/::after$/, ""))).toHaveLength(count)
  })

  it("uses a text cursor for figure labels", () => {
    const stylesheet = new CSSStyleSheet()
    stylesheet.replaceSync(editorStyleString)
    const rule = Array.from(stylesheet.cssRules).find(rule =>
      (rule as CSSStyleRule).selectorText === "summary, figcaption"
    ) as CSSStyleRule
    expect(rule.style.cursor).toBe("text")
  })

  it("leaves empty block caret placeholders visible without adding authored text", () => {
    const placeholder = editorStyleString.match(/:is\(\s*address,[\s\S]*?\):empty::before\s*\{([^}]+)\}/)?.[1]
    expect(placeholder).toContain('content: "\\200B"')
    expect(placeholder).not.toMatch(/visibility:\s*hidden/)
  })

  it("uses the main-DOM stylesheet to style exposed shadow parts", () => {
    const appendix = editor.appendix
    const overlay = editor.features.transformation.overlay
    const stylesheet = document.adoptedStyleSheets.find(sheet => hasExactSelector(sheet, "html"))
    const owner = {}
    editor.lockEditing(owner)
    const lockSheet = appendix.adoptedStyleSheets.find(sheet =>
      Array.from(sheet.cssRules).some(rule => (rule as CSSStyleRule).selectorText?.includes(":not(.◆ai-review-toolbar)")),
    )
    editor.unlockEditing(owner)

    expect(stylesheet).toBeInstanceOf(CSSStyleSheet)
    expect(lockSheet).toBeInstanceOf(CSSStyleSheet)
    expect(appendix.adoptedStyleSheets).not.toContain(lockSheet)
    const lockRule = Array.from(lockSheet!.cssRules).find(rule =>
      (rule as CSSStyleRule).selectorText?.includes(":not(.◆ai-review-toolbar)")) as CSSStyleRule
    expect(lockRule.style.display).toBe("none")
    expect(appendix.adoptedStyleSheets.some(sheet => Array.from(sheet.cssRules).some(rule => (rule as CSSKeyframesRule).name === "blink"))).toBe(true)
    expect(editorStyleString).toContain("body::part(transform-overlay)")
    expect(overlay.getAttribute("part")).toContain("transform-overlay")
    expect(overlay.querySelector("#◆transform-overlay-scale-up-left")?.getAttribute("part"))
      .toContain("transform-overlay-scale-up-left")
  })

  it("gives tables full width and shows an editing placeholder for empty tables", () => {
    const stylesheet = document.adoptedStyleSheets.find(sheet => hasExactSelector(sheet, "html"))!
    const tableRule = Array.from(stylesheet.cssRules)
      .find(rule => (rule as CSSStyleRule).selectorText === ":where(table)") as CSSStyleRule | undefined
    const cellRule = Array.from(stylesheet.cssRules)
      .find(rule => (rule as CSSStyleRule).selectorText === ":where(td, th)") as CSSStyleRule | undefined

    expect(tableRule?.style.boxSizing).toBe("border-box")
    expect(tableRule?.style.width).toBe("100%")
    expect(tableRule?.style.borderCollapse).toBe("collapse")
    expect(cellRule).toBeUndefined()
    expect(editorStyleString).toMatch(/:where\(table:not\(:has\(td, th\)\)\)::after\s*\{[\s\S]*?display:\s*table-cell;[\s\S]*?height:\s*2\.2rem;[\s\S]*?border:\s*1px dashed #aeb8c4;[\s\S]*?content:\s*"";/)
  })

  it("keeps body spacing in theme margins and aligns the empty caret with the content edge", () => {
    const stylesheet = new CSSStyleSheet()
    stylesheet.replaceSync(editorStyleString)
    const rules = Array.from(stylesheet.cssRules) as CSSStyleRule[]
    for(const rule of rules.filter(rule => /^body(?::has\(> :last-child\))?$/.test(rule.selectorText))) {
      expect(rule.style.padding).toBe("")
      expect(rule.style.paddingBlockEnd).toBe("")
    }
    const body = rules.find(rule => rule.selectorText === "body")!
    expect(body.style.minHeight).toBe("calc(100% - 2.5rem)")
    // Happy DOM omits ::part rules from CSSOM, so inspect this rule's source.
    const caret = editorStyleString.match(/body::part\(empty-document-caret\)\s*\{([^}]*)\}/)?.[1]
    expect(caret).toMatch(/left:\s*var\(--empty-caret-left,\s*anchor\(left\)\);/)
    expect(caret).toMatch(/top:\s*var\(--empty-caret-top,\s*anchor\(top\)\);/)
  })

  it.each([
    ["audio", 175, 35], ["video", 175, 70], ["img", 32, 32], ["picture", 32, 32],
    ["svg", 32, 32], ["iframe", 320, 70], ["embed", 320, 70], ["object", 320, 70],
  ] as const)("sets minimum editing dimensions for %s", (tag, width, height) => {
    const element = tag === "svg" ? document.createElementNS("http://www.w3.org/2000/svg", "svg") : document.createElement(tag)
    if(tag === "svg") element.setAttribute("viewBox", "0 0 1600 900")
    document.body.append(element)
    try {
      // Happy DOM does not resolve complex :not() selectors on SVG elements.
      const style = tag === "svg"
        ? (Array.from(document.adoptedStyleSheets.flatMap(sheet => Array.from(sheet.cssRules)))
          .find(rule => (rule as CSSStyleRule).selectorText?.includes("svg:not(svg *)")) as CSSStyleRule).style
        : getComputedStyle(element)
      expect(style.minWidth).toBe(["iframe", "embed", "object"].includes(tag) ? `min(${width}px, 100%)` : `${width}px`)
      expect(style.minHeight).toBe(`${height}px`)
    }
    finally { element.remove() }
  })

  it("outlines empty graphics without adding a layout-affecting border", () => {
    const stylesheet=new CSSStyleSheet()
    stylesheet.replaceSync(editorStyleString)
    const rule=Array.from(stylesheet.cssRules).find(rule=>(rule as CSSStyleRule).selectorText === "svg[viewBox]:empty") as CSSStyleRule
    expect(rule.style.outlineWidth).toBe("1px")
    expect(rule.style.outlineStyle).toBe("solid")
    expect(rule.style.outlineColor).toBe("#cbd5e1")
    expect(rule.style.border).toBe("")
  })

  it("allows html to paint the document background", () => {
    const rules = Array.from(document.adoptedStyleSheets.flatMap(sheet => Array.from(sheet.cssRules))) as CSSStyleRule[]
    const htmlRule = rules.find(rule => rule.selectorText === "html")!
    const otherLayouts = rules.find(rule => rule.selectorText === "html:has(> body:is(.ww-canvas, .ww-slides, .ww-board))")!
    expect(htmlRule.style.background).toBe("")
    expect(otherLayouts.style.background).toBe("transparent")
  })

  it("starts with an editable default paragraph", () => {
    const rules = document.adoptedStyleSheets.flatMap(sheet => Array.from(sheet.cssRules)) as CSSStyleRule[]
    const bodyRule = rules.find(rule => rule.selectorText === "body")

    expect(bodyRule?.style.margin).toBe("")
    expect(bodyRule?.style.getPropertyValue("anchor-name")).toBe("--body-anchor")
    expect(bodyRule?.style.padding).toBe("")
    expect(bodyRule?.style.minHeight).toBe("calc(100% - 2.5rem)")
    expect(bodyRule?.style.maxWidth).toBe("")
    expect(bodyRule?.style.pointerEvents).toBe("auto")
    expect(bodyRule?.style.userSelect).toBe("text")
    expect(document.body).not.toHaveAttribute("contenteditable")
    expect(editor.doc.body.getAttribute("contenteditable")).toBeUndefined()
    expect(editor.toHTML()).not.toContain("contenteditable")
    expect(editor.toHTML(true)).toBe("<p></p>")
    expect($.anchor).toBe(document.body.firstElementChild)
    expect(editor.features.selection.emptyDocumentCaret).toBeNull()
    expect(editor.features.selection.hoverCaret?.getRootNode()).toBe(editor.appendix)
    expect(editorStyleString).toContain("body::part(empty-document-caret)")
    expect(editorStyleString).toMatch(/body::part\(empty-document-caret\)\s*\{[^}]*left:\s*var\(--empty-caret-left,\s*anchor\(left\)\);/)
    expect(editorStyleString).toContain("body::part(presence-caret)")
    expect(editorStyleString).toContain("body::part(presence-element-selection)")
    expect(editorStyleString).toContain("body::part(presence-element-selection-label)")
    expect(editorStyleString).toMatch(/:state\(ww-element-selected\)\s*\{[\s\S]*?anchor-name:\s*--selection-anchor;/)
    expect(editorStyleString).toMatch(/:state\(ww-element-selected\),\s*:state\(ww-element-selected\):hover\s*\{[\s\S]*?outline:\s*none;/)
    expect(editorStyleString).toMatch(/body::part\(selection-caret\)\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?position-anchor:\s*--selection-anchor;/)
    expect(editorStyleString).toMatch(/body::part\(selection-caret-node\),[\s\S]*?body::part\(selection-caret-capture\)\s*\{[\s\S]*?left:\s*anchor\(left\);[\s\S]*?width:\s*anchor-size\(width\);[\s\S]*?outline:\s*2px dotted var\(--sl-color-primary-400\);[\s\S]*?outline-offset:\s*2px;/)
    expect(editorStyleString).toMatch(/body::part\(selection-caret-capture\)\s*\{[\s\S]*?outline:\s*2px solid var\(--sl-color-primary-400\);/)
    expect(editorStyleString).toMatch(/body\s+\*:not\(\s*:where\(/)
    // Hover inside BODY:has() would restyle the whole document on every hover
    // change; the selection feature states it on the outline's parts.
    expect(editorStyleString).toMatch(/::part\(hover-caret-suppressed\) \{\n  display: none;/)
    expect(editorStyleString).toContain("::part(hover-caret-native),")
    expect(editorStyleString).not.toMatch(/body[^{]*:has\([^{]*:hover[^{]*::part\(/)
    expect(editorStyleString).toMatch(/:state\(ww-element-selected\)\s+\*\s*\{[\s\S]*?caret-color:\s*transparent\s*!important;/)
    // Native caret suppression names the elements around the selection, not
    // every element: a state on BODY above `*` or `::selection` restyles the
    // whole document whenever it changes.
    expect(editorStyleString).toMatch(/\n:state\(ww-node-caret-host\),\s*:state\(ww-node-caret-host\)\s+\*\s*\{\s*caret-color:\s*transparent\s*!important;\s*\}/)
    expect(editorStyleString).toMatch(/@layer webwriter-theme \{\s*:state\(ww-gap-caret-host\)\s*\{\s*caret-color:\s*transparent;\s*\}\s*\}\s*html:state\(ww-gap-caret-host\),\s*body:state\(ww-gap-caret-host\)\s*\{\s*caret-color:\s*transparent\s*!important;\s*\}/)
    expect(editorStyleString).toMatch(/\n:state\(ww-drop-caret-host\),\s*:state\(ww-drop-caret-host\)\s+\*\s*\{\s*caret-color:\s*transparent\s*!important;\s*\}/)
    expect(editorStyleString).not.toMatch(/body:state\(ww-(?:gap-caret-visible|node-selection-active|drop-selection-active)\)(?:\s+\*)?\s*[,{][^}]*caret-color/)
    expect(editorStyleString).not.toMatch(/ww-gap-caret-visible[^{]*\{[^}]*::selection/)
    expect(editorStyleString).toMatch(/body:state\(ww-node-selection-active\)\s+:state\(ww-element-capture-selected\):not\(:state\(ww-surface-capture\)\),\s*body:state\(ww-node-selection-active\)\s+math:state\(ww-element-capture-selected\)\s+\*\s*\{[\s\S]*?caret-color:\s*auto\s*!important;/)
    expect(editorStyleString).toMatch(/body:state\(ww-table-cell-selection\),\s*body:state\(ww-table-cell-selection\)\s+\*\s*\{[\s\S]*?caret-color:\s*transparent\s*!important;/)
    expect(editorStyleString).toMatch(/body:state\(ww-table-cell-selection\)::selection,\s*body:state\(ww-table-cell-selection\)\s+\*::selection\s*\{[\s\S]*?background:\s*transparent;/)
    expect(editorStyleString).toMatch(/body:state\(ww-editing-locked\),\s*body:state\(ww-editing-locked\)\s+\*\s*\{[\s\S]*?caret-color:\s*transparent\s*!important;/)
    expect(editorStyleString).toMatch(/body:state\(ww-editing-locked\)::selection,\s*body:state\(ww-editing-locked\)\s+\*::selection\s*\{[\s\S]*?background:\s*transparent\s*!important;/)
    expect(editorStyleString).toMatch(/td:state\(ww-table-cell-selected\),\s*th:state\(ww-table-cell-selected\)\s*\{[\s\S]*?box-shadow:\s*inset 0 0 0 2px var\(--sl-color-primary-400\);[\s\S]*?rgb\(56 189 248 \/ 6%\)/)
    expect(editorStyleString).toMatch(/:state\(ww-element-selected\):not\(:state\(ww-element-capture-selected\)\)::selection,\s*:state\(ww-element-selected\):not\(:state\(ww-element-capture-selected\)\)\s+\*::selection\s*\{[\s\S]*?background:\s*transparent;/)
    expect(editorStyleString).not.toMatch(/:state\(ww-element-selected\)::selection[\s\S]*?background:\s*transparent;/)
    expect(editorStyleString).not.toMatch(/:state\(ww-element-selected\)\s*,\s*:state\(ww-element-selected\)\s+\*\s*\{[\s\S]*?caret-color:\s*transparent\s*!important;/)
    expect(editorStyleString).toMatch(/body::part\(presence-element-selection\)[\s\S]*?outline:\s*2px solid color-mix\(in srgb, var\(--presence-color\) 40%, transparent\);[\s\S]*?outline-offset:\s*2px;/)
    expect(editorStyleString).toContain("body::part(selection-caret)")
    expect(editorStyleString).not.toMatch(/body\s*>\s*\*\s*\+\s*\*\s*\{[^}]*margin-block-start:/)
    expect(editorStyleString).toMatch(/body\s*>\s*:last-child:not\(:where\(:state\(ww-gap-after-selected\)\)\)\s*\{[^}]*margin-block-end:\s*0;/)
    expect(editorStyleString).not.toMatch(/body:has\(>\s*:last-child\)\s*\{[^}]*padding/)
    expect(editorStyleString).toMatch(/body::part\(presence-caret-label\)[\s\S]*?width:\s*1\.125rem;/)
    expect(editorStyleString).toMatch(/body::part\(presence-caret-label\)[\s\S]*?font:\s*8px\/1\.25/)
    expect(editorStyleString).toMatch(/body::part\(presence-caret-label\)[\s\S]*?color:\s*white;[\s\S]*?background:\s*color-mix\(in srgb, var\(--presence-color\) 40%, transparent\);/)
    expect(editorStyleString).toMatch(/body::part\(presence-caret-label\)[\s\S]*?user-select:\s*none;/)
    expect(editorStyleString).toContain("body::part(presence-gap-caret-label)")
    expect(editorStyleString).toContain("::highlight(insertion-trigger)")
    expect(editorStyleString).toMatch(/::highlight\(insertion-trigger\)[\s\S]*?color:\s*#5279a2;/)
    expect(editorStyleString).toMatch(/body::part\(presence-gap-caret-label\)[\s\S]*?transform:\s*translateX\(-100%\)/)
    expect(editorStyleString).toMatch(/body::part\(presence-gap-caret\)[\s\S]*?color:\s*color-mix\(in srgb, var\(--presence-color\) 40%, transparent\);/)

    expect(editorStyleString).toMatch(/body::part\(presence-gap-caret\)::after\s*\{[\s\S]*?animation:\s*none;/)
    expect(editorStyleString).toMatch(/\):is\(:hover, :state\(ww-pointer-hovered\)\)\s*\{[\s\S]*?anchor-name:\s*--hover-anchor;/)
    expect(editorStyleString).toMatch(/:state\(ww-element-hovered\)\s*\{[\s\S]*?anchor-name:\s*--hover-anchor;/)
    expect(editorStyleString).toMatch(/:state\(ww-style-target-hovered\)\s*\{[\s\S]*?anchor-name:\s*--hover-anchor;/)
    expect(editorStyleString).toMatch(/\):not\(table \*\):is\(:hover, :state\(ww-pointer-hovered\)\)\s*\{[\s\S]*?anchor-name:\s*--hover-anchor;/)
    expect(editorStyleString).toMatch(/body table:is\(:hover, :state\(ww-pointer-hovered\)\)\s*\{[\s\S]*?anchor-name:\s*--hover-anchor;/)
    expect(editorStyleString).toMatch(/:state\(ww-element-selected\):is\(:hover, :state\(ww-pointer-hovered\), :state\(ww-element-hovered\)\):not\(table \*\)\s*\{[\s\S]*?anchor-name:\s*--selection-anchor, --hover-anchor;/)
    expect(editorStyleString).toMatch(/:state\(ww-element-selected\):state\(ww-style-target-hovered\):not\(table \*\)\s*\{[\s\S]*?anchor-name:\s*--selection-anchor, --hover-anchor;/)
    expect(editorStyleString).toMatch(/:state\(ww-empty-root-selected\):is\(:hover, :state\(ww-pointer-hovered\), :state\(ww-element-hovered\)\):not\(table \*\)\s*\{[\s\S]*?anchor-name:\s*--empty-selected, --hover-anchor;/)
    expect(editorStyleString).toContain("anchor-name: --ww-popup-bubble, --hover-anchor;")
    expect(editorStyleString).toContain("anchor-name: --ww-popup-bubble, --selection-anchor;")
    expect(editorStyleString).toContain("anchor-name: --ww-popup-bubble, --selection-anchor, --hover-anchor;")
    expect(editorStyleString).toMatch(/body::part\(hover-caret\)\s*\{[^}]*position:\s*fixed;[^}]*position-anchor:\s*--hover-anchor;[^}]*width:\s*anchor-size\(width\);/)
    expect(editorStyleString).toMatch(/:where\(body:state\(ww-authoring\)\)::part\(hover-caret\)\s*\{[^}]*outline:\s*1px dotted var\(--sl-color-gray-400, #94a3b8\);[^}]*outline-offset:\s*2px;/)
    expect(editorStyleString).toMatch(/:where\(body:state\(ww-authoring\)\)::part\(hover-float-outline\)\s*\{[^}]*stroke:\s*var\(--hover-edge-color,/)
    expect(editorStyleString).toMatch(/body:has\(:state\(ww-style-target-hovered\)\)::part\(hover-caret\),\s*body:state\(ww-style-target-hovered\)::part\(hover-caret\)\s*\{[\s\S]*?display:\s*block;/)
    expect(editorStyleString).toMatch(/body:has\(:state\(ww-element-hovered\)\)::part\(hover-caret\),\s*body:has\(:state\(ww-toolbox-heading-hovered\)\)::part\(hover-caret\),\s*body::part\(hover-caret-selectable\):hover\s*\{[^}]*--hover-edge-color:\s*var\(--sl-color-gray-400, #94a3b8\);[^}]*--hover-edge-width:\s*2px;/)
    expect(editorStyleString).toMatch(/body:state\(ww-element-hovered\)::part\(hover-caret\)\s*\{[\s\S]*?position-anchor:\s*auto;[\s\S]*?inset:\s*0;[\s\S]*?background:\s*transparent;/)
    expect(editorStyleString).not.toContain("body:state(ww-element-hovered)::after")
    expect(editorStyleString).toMatch(/body:state\(ww-element-selected\)::part\(selection-caret-node\)\s*\{[\s\S]*?inset:\s*0;[\s\S]*?outline:\s*none;[\s\S]*?background:\s*transparent;/)
    expect(editorStyleString).not.toContain("body:state(ww-element-selected)::after")
    expect(editorStyleString).toContain("body::part(hover-caret)")
    expect(editorStyleString).toMatch(/summary:is\(:empty, :has\(> br:only-child\)\)::before\s*\{[\s\S]*?content:\s*"Summary";/)
    expect(editorStyleString).toMatch(/summary,\s*figcaption\s*\{\s*cursor:\s*text;/)
    // The selection feature marks a hovered summary or caption on the outline itself.
    expect(editorStyleString).toMatch(/::part\(hover-caret-suppressed\)\s*\{\s*display:\s*none;/)
    expect(editorStyleString).toMatch(/summary::after\s*\{\s*cursor:\s*pointer;\s*\}/)
    expect(editorStyleString).not.toMatch(/summary:is\([^{}]*\)::after\s*\{[^}]*content:/)
    // DETAILS tests for the pair: a sibling combinator between the subject and
    // an unkeyed SUMMARY restyles every paragraph beside each inserted block.
    const pair = "details:has(> summary:first-child):where(:not(:has(> :not(:first-child):not(:last-child)))) > p:last-child"
    expect(editorStyleString).toContain(`${pair}:is(:empty, :has(> br:only-child))::after {\n  content: "Details";`)
    expect(editorStyleString).toContain(`${pair}:has(> br:only-child) > br {\n  display: none;`)
    expect(editorStyleString).not.toMatch(/summary:first-child \+ p\b/)
    expect(editorStyleString).toContain("body::part(virtual-list-caret)")
    expect(editorStyleString).not.toMatch(/^(?:html|body)(?::state\(ww-template-active\))?\s*\{[^}]*overflow(?:-x)?:\s*hidden;/m)
    expect(editorStyleString).toMatch(/@media screen\s*\{\s*html:has\(> body:state\(ww-template-active\)\),\s*body:state\(ww-template-active\)\s*\{\s*overflow: clip !important;\s*scrollbar-gutter: auto !important;\s*block-size: 100dvh !important;/)
    expect(editorStyleString).not.toMatch(/body:state\(ww-template-active\) > \[role~="document"\](?::only-child)?\s*\{/)
    expect(editorStyleString).toMatch(/body:state\(ww-template-active\):has\(> \[role~="document"\]:state\(ww-element-selected\)\)::part\(selection-caret-node\),\s*body:state\(ww-template-active\):has\(> \[role~="document"\]:state\(ww-element-selected\)\)::part\(selection-caret-capture\)\s*\{[^}]*background:\s*transparent;/)
    expect(editorStyleString).not.toContain("template-add")
    expect(editorStyleString).not.toContain('content: "Content"')
    expect(editorStyleString).toMatch(/summary:is\(:empty, :has\(> br:only-child\)\):state\(ww-empty-selected\)::before[\s\S]*?border-inline-start-color:\s*currentColor;/)
    expect(editorStyleString).toMatch(/@keyframes summary-caret-blink\s*\{\s*50%\s*\{\s*border-inline-start-color:\s*transparent;/)
    expect(editorStyleString).toMatch(/dl > dt:is\(:empty, :has\(br:only-child\)\)::after[\s\S]*?content:\s*"Term";/)
    expect(editorStyleString).toMatch(/dl > dd:is\(:empty, :has\(br:only-child\)\)::after[\s\S]*?content:\s*"Description";/)
    expect(editorStyleString).not.toMatch(/:is\(ul, ol, menu\):empty[\s\S]*?display:\s*list-item;/)
    expect(editorStyleString).toMatch(/:is\(picture, img, video, iframe, embed, object\):state\(ww-media-empty\),\s*body::part\(graphic-image-placeholder\)\s*\{[^}]*border:\s*1px dashed #6b7280;/)
    expect(editorStyleString).not.toMatch(/:state\(ww-media-empty\):state\(ww-element-selected\)\s*\{/)
    const mediaWidths = ["picture:where(:not(html:state(ww-canvas-active) *, :is(td, th) *))", ":is(audio, video)"]
      .map(selector => rules.find(rule => rule.selectorText === resolvePresentationSelector(document, selector))?.style)
    const mediaHeight = rules.find(rule => rule.selectorText === resolvePresentationSelector(document, ":is(picture:where(:not(html:state(ww-canvas-active) *, :is(td, th) *)), video)"))?.style
    for(const mediaWidth of mediaWidths) {
      expect(mediaWidth?.width).toBe("100%")
      expect(mediaWidth?.height).toBe("")
      expect(mediaWidth?.getPropertyValue("aspect-ratio")).toBe("")
    }
    expect(mediaHeight?.height).toBe("auto")
    expect(editorStyleString).toMatch(/:is\(picture, img, video\):state\(ww-media-empty\)\s*\{[^}]*?aspect-ratio:\s*16\s*\/\s*9;/)
    expect(editorStyleString).not.toContain("audio:state(ww-media-empty)::-webkit-media-controls-enclosure")
    expect(editorStyleString).not.toMatch(/:is\([^)]*audio[^)]*\):state\(ww-media-empty\)\s*\{/)
    expect(editorStyleString).not.toMatch(/body:has\(:state\(ww-media-empty\):is\(:state\(ww-gap-before-selected\), :state\(ww-gap-after-selected\)\)\)::part\(gap-caret\)\s*\{[\s\S]*?display:\s*none;/)
  })

  it("names the empty-selection anchor only on the roots whose empty-document caret uses it", () => {
    // The caret is shown only for BODY or a [role~="document"] child of BODY.
    // Once BODY has matched any positional rule, each insertion into it while
    // a rule holds an empty paragraph's position restyles every paragraph, so
    // no rule may carry the position of an ordinary empty block.
    const css = editorStyleString.replace(/\/\*[\s\S]*?\*\//g, "")
    const rules = Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g), ([, selector, body]) => [selector.trim(), body] as const)
    const anchorRules = rules.filter(([, body]) => /anchor-name:[^;]*--empty-selected/.test(body)).map(([selector]) => selector)
    const hover = ":is(:hover, :state(ww-pointer-hovered), :state(ww-element-hovered))"
    expect(anchorRules).toEqual([
      ":state(ww-empty-root-selected)",
      `:state(ww-empty-root-selected)${hover}:not(table *)`,
      ":state(ww-empty-root-selected):state(ww-style-target-hovered):not(table *)",
      `body:state(ww-empty-selected)${hover}`,
      "body:state(ww-empty-selected):state(ww-style-target-hovered)",
    ])
    // BODY:has(…) tests are decided by presentation-state.js, not by CSS.
    const stateRules = rules.map(([selector]) => selector).filter(selector => /:state\(ww-empty-(?:(?:root|surface)-)?selected\)/.test(selector) && !/^body:has\(/.test(selector))
    expect(stateRules.length).toBeGreaterThan(anchorRules.length)
    document.body.innerHTML = "<p>one</p><p></p><p>two</p>"
    const paragraph = document.body.children[1]
    try {
      setPresentationState(paragraph, "empty-selected")
      for(const selector of stateRules) expect(resolvePresentationSelector(document, selector)).not.toContain("p:nth-child(2)")
      setPresentationState(document.body, "empty-root-selected")
      expect(resolvePresentationSelector(document, anchorRules[0])).toBe(":where(body):not(.ww-inactive-presentation)")
    }
    finally {
      clearPresentationState(paragraph, "empty-selected")
      clearPresentationState(document.body, "empty-root-selected")
      document.body.replaceChildren()
    }
  })

  it("restores the default paragraph after a direct DOM change empties the body", async () => {
    document.body.replaceChildren()

    await new Promise<void>(resolve => queueMicrotask(resolve))

    expect(editor.toHTML(true)).toBe("<p></p>")
  })

  it.each(["style", "class"])("restores static content after a %s change", async attribute => {
    const style = document.createElement("style")
    style.textContent = ".positioned-test { position: absolute; }"
    document.head.append(style)
    try {
      document.body.innerHTML = "<p>Keep</p>"
      const original = document.body.firstElementChild!
      original.setAttribute(attribute, attribute === "style" ? "position: fixed" : "positioned-test")
      await vi.waitFor(() => expect(document.body.children).toHaveLength(2))
      expect(document.body.firstElementChild).toBe(original)
      expect(document.body.lastElementChild?.localName).toBe("p")
      expect(document.body.lastElementChild?.textContent).toBe("")
      expect(editor.toHTML(true)).toMatch(/<p><\/p>$/)
    }
    finally { style.remove() }
  })

  it("moves a user-editing selection into the restored paragraph", () => {
    document.body.replaceChildren()
    document.body.dispatchEvent(new InputEvent("input", {
      bubbles: true,
      inputType: "deleteContentBackward",
    }))

    const paragraph = document.body.firstElementChild
    expect(editor.toHTML(true)).toBe("<p></p>")
    expect($.anchor).toBe(paragraph)
    expect($.anchorOffset).toBe(0)
    expect($.isEmptyDocumentSelection).toBe(false)
  })

  it("wraps native body text beside the restored paragraph and preserves the caret", () => {
    document.body.innerHTML = "<p></p>"
    $.move(document.body.firstElementChild!)
    editor.features.manipulation.delete("backward")
    const paragraph = document.body.firstElementChild!
    const text = document.createTextNode("typed")
    paragraph.before(text)
    $.move(text, 3)

    document.body.dispatchEvent(new InputEvent("input", {bubbles: true, inputType: "insertText", data: "typed"}))

    expect(editor.toHTML(true)).toBe("<p>typed</p><p></p>")
    expect(document.body.lastElementChild).toBe(paragraph)
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(3)
    editor.doc.syncFromDOM()
    // The mirror also carries transient repair provenance; its authored
    // projection must contain only the original content and restored block.
    expect((editor.doc.yxmlToDomNode(editor.doc.body) as unknown as Element).outerHTML).toBe("<body><p>typed</p><p></p></body>")
  })

  it("repairs only native body text runs while retaining comments, widgets and whitespace", () => {
    document.body.innerHTML = ' \n<!--before-->one<!--between--><unknown-widget custom="yes">private</unknown-widget>two<p>kept</p>'
    const comment = document.body.childNodes[1]
    const widget = document.querySelector("unknown-widget")!
    const paragraph = document.querySelector("p")!
    const text = widget.nextSibling!
    $.selectRange(text, 0, text, 2)

    document.body.dispatchEvent(new InputEvent("input", {bubbles: true, inputType: "insertReplacementText"}))

    expect(editor.toHTML(true)).toBe(' \n<!--before--><p>one</p><!--between--><unknown-widget custom="yes">private</unknown-widget><p>two</p><p>kept</p>')
    expect(document.body.childNodes[1]).toBe(comment)
    expect(document.querySelector("unknown-widget")).toBe(widget)
    expect(document.body.lastElementChild).toBe(paragraph)
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(0)
    expect($.focus).toBe(text)
    expect($.focusOffset).toBe(2)
  })

  it("keeps text repair in the same undo step as native insertion", () => {
    document.body.innerHTML = "<p></p>"
    $.move(document.body.firstElementChild!)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const first = document.createTextNode("ab")
    const second = document.createTextNode("cd")
    document.body.prepend(first, second)
    $.move(second, 1)
    document.body.dispatchEvent(new InputEvent("input", {bubbles: true, inputType: "insertText"}))
    expect(editor.toHTML(true)).toBe("<p>abcd</p><p></p>")
    expect($.anchor?.textContent).toBe("abcd")
    expect($.anchorOffset).toBe(3)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()

    editor.doc.undo()
    expect(editor.toHTML(true)).toBe("<p></p>")
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe("<p>abcd</p><p></p>")
    expect(Array.from(document.body.childNodes).every(node => !(node instanceof Text))).toBe(true)
  })

  it("retains the adjusted body endpoint when wrapping a run with a text endpoint", () => {
    const first = document.createTextNode("ab"), second = document.createTextNode("cd")
    document.body.replaceChildren(first, second, document.createElement("p"))
    $.selectRange(second, 1, document.body, 3)
    document.body.dispatchEvent(new InputEvent("input", {bubbles: true, inputType: "insertText"}))

    expect(editor.toHTML(true)).toBe("<p>abcd</p><p></p>")
    expect($.anchor).toBe(second)
    expect($.anchorOffset).toBe(1)
    expect($.focus).toBe(document.body)
    expect($.focusOffset).toBe(2)
  })

  it("preserves authored widget contenteditable attributes in saved HTML", () => {
    document.body.innerHTML = '<webwriter-demo contenteditable="true" spellcheck="false" value="7"></webwriter-demo>'
      + '<template><span class="authored ◆text-selected">Template</span><i class="◆editor-only">helper</i></template>'

    expect(editor.toHTML(true)).toBe('<webwriter-demo contenteditable="true" spellcheck="false" value="7"></webwriter-demo>'
      + '<template><span class="authored">Template</span></template>')
    document.body.replaceChildren()
  })

  it("preserves authored contenteditable values on ordinary and custom elements", () => {
    document.body.innerHTML = '<blockquote contenteditable="false" spellcheck="true"><demo-widget contenteditable="false" spellcheck="true"></demo-widget></blockquote>'

    expect(editor.toHTML(true)).toBe('<blockquote contenteditable="false" spellcheck="true"><demo-widget contenteditable="false" spellcheck="true"></demo-widget></blockquote>')
    document.body.replaceChildren()
  })

  it("extracts current input and textarea values without interpreting them as HTML", () => {
    const template = document.createElement("template")
    template.innerHTML = '<p><input value="old"> / <textarea>old</textarea></p>'
    template.content.querySelector("input")!.value = '<b>current</b>'
    template.content.querySelector("textarea")!.value = 'new notes'
    const {fragment} = editor.prepareHTMLFragment(template.content, true)
    expect(fragment.firstElementChild?.outerHTML).toBe('<p>&lt;b&gt;current&lt;/b&gt; / new notes</p>')
  })

  it("preserves absent and explicit editing attributes on arbitrary DOM insertions", async () => {
    document.body.innerHTML = '<blockquote><p>Keep</p></blockquote>'
    const blockquote = document.querySelector("blockquote")!
    blockquote.insertAdjacentHTML("beforeend", '<demo-widget contenteditable="false"><span contenteditable="false">Keep</span><nested-widget></nested-widget></demo-widget><div is="custom-widget"></div>')
    await new Promise(resolve => setTimeout(resolve, 0))
    const widget = blockquote.querySelector("demo-widget")!
    const shadow = widget.attachShadow({mode: "open"})
    shadow.innerHTML = '<private-widget contenteditable="false"></private-widget>'
    const removed = document.createElement("removed-widget")
    blockquote.append(removed)
    removed.remove()

    expect(widget).toHaveAttribute("contenteditable", "false")
    expect(blockquote.querySelector("nested-widget")).not.toHaveAttribute("contenteditable")
    expect(blockquote.querySelector("[is]")).not.toHaveAttribute("contenteditable")
    expect(blockquote.querySelector("span")).toHaveAttribute("contenteditable", "false")
    expect(shadow.firstElementChild).toHaveAttribute("contenteditable", "false")
    expect(removed).not.toHaveAttribute("contenteditable")

    widget.removeAttribute("contenteditable")
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(widget).not.toHaveAttribute("contenteditable")
    widget.setAttribute("contenteditable", "plaintext-only")
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(widget).toHaveAttribute("contenteditable", "plaintext-only")
  })

  it.each([false, true])("preserves widget editing attributes on save, including inert templates (offline=%s)", async offline => {
    document.body.innerHTML = '<demo-widget contenteditable="false" value="7"></demo-widget><div is="custom-widget" contenteditable="true"></div><template><nested-widget contenteditable="plaintext-only"></nested-widget></template>'
    const saved = await editor.serializeHTML(offline)
    expect(saved).toContain('<demo-widget contenteditable="false" value="7"></demo-widget>')
    expect(saved).toContain('<div is="custom-widget" contenteditable="true"></div>')
    expect(saved).toContain('<template><nested-widget contenteditable="plaintext-only"></nested-widget></template>')
    expect(document.querySelector("demo-widget")).toHaveAttribute("contenteditable", "false")
  })

  it("keeps data URLs in offline CSS as authored", async () => {
    document.body.innerHTML = `<p style="background-image: url('data:image/svg+xml;utf8,<svg xmlns=&quot;http://www.w3.org/2000/svg&quot;></svg>')">x</p>`
    const style = document.querySelector("p")!.getAttribute("style")
    const saved = await editor.serializeHTML(true)
    const paragraph = new DOMParser().parseFromString(saved, "text/html").querySelector("p")!
    expect(paragraph.getAttribute("style")).toBe(style)
    expect(paragraph.attributes).toHaveLength(1)
  })

  it("unwraps every form element and preserves allowed nested content", () => {
    const {fragment} = editor.parseHTMLFragment('<form><fieldset><legend>Title</legend><p>before <label><em>label</em></label><datalist><option value="choice"></option></datalist><selectedcontent>selected</selectedcontent> after</p></fieldset></form>', true)
    expect(fragment.textContent).toBe("Titlebefore labelchoiceselected after")
    expect(Array.from(fragment.children, element => element.outerHTML).join("")).toBe('<p>before <i>label</i>choiceselected after</p>')
  })

  it("does not expose temporary schema attributes to registered widgets", () => {
    const observed: string[] = []
    class PreparationProbe extends HTMLElement {
      static observedAttributes = ["contenteditable"]

      attributeChangedCallback(name: string, _oldValue: string | null, newValue: string | null) {
        observed.push(`${name}=${newValue}`)
      }

      connectedCallback() {
        observed.push(`connected=${this.getAttribute("contenteditable")}`)
      }
    }
    customElements.define("ww-preparation-probe", PreparationProbe)

    const inertDocument = new DOMParser().parseFromString(
      '<ww-preparation-probe contenteditable="true"></ww-preparation-probe>',
      "text/html",
    )
    const source = inertDocument.createDocumentFragment()
    source.append(...Array.from(inertDocument.body.childNodes))
    const {fragment} = editor.prepareHTMLFragment(source)
    expect(fragment.firstElementChild).toHaveAttribute("contenteditable", "true")
    expect(observed).not.toContain("contenteditable=false")

    document.body.append(fragment)
    expect(observed).not.toContain("connected=false")
    document.body.replaceChildren()
  })

  it("hides Chromium's native label for an empty Details element", () => {
    expect(editorStyleString).toMatch(/details:empty\s*\{[\s\S]*?color:\s*transparent;/)
  })

  it("keeps a selected closed dialog in editable document flow", () => {
    expect(editorStyleString).toMatch(/dialog:state\(ww-dialog-editing\)\s*\{[\s\S]*?display:\s*block\s*!important;[\s\S]*?position:\s*static\s*!important;[\s\S]*?z-index:\s*auto\s*!important;[\s\S]*?min-width:\s*0\s*!important;[\s\S]*?max-height:\s*none\s*!important;[\s\S]*?overflow:\s*visible\s*!important;/)
    expect(editorStyleString).toMatch(/dialog:state\(ww-dialog-editing\)::backdrop\s*\{[\s\S]*?display:\s*none\s*!important;/)
  })

  it("does not duplicate constructed stylesheets when the appendix is revisited", () => {
    const documentSheetCount = document.adoptedStyleSheets.filter(sheet => hasSelector(sheet, "html")).length
    const appendix = editor.appendix
    const appendixSheetCount = appendix.adoptedStyleSheets.length

    editor.appendix

    expect(document.adoptedStyleSheets.filter(sheet => hasSelector(sheet, "html"))).toHaveLength(documentSheetCount)
    expect(appendix.adoptedStyleSheets).toHaveLength(appendixSheetCount)
  })

  it("marks every editing lock without serializing the marker", () => {
    const owner = {}
    editor.lockEditing(owner)
    const slot = Array.from(editor.appendix.children)
      .find(element => element.localName === "slot" && !element.hasAttribute("name")) as HTMLSlotElement

    expect(hasPresentationState(document.body, "editing-locked")).toBe(true)
    expect(document.body.inert).toBe(false)
    expect(slot.inert).toBe(true)
    expect(editor.toHTML()).not.toContain("◆editing-locked")
    expect(editor.toHTML()).not.toContain(" inert")

    editor.unlockEditing(owner)
    expect(hasPresentationState(document.body, "editing-locked")).toBe(false)
    expect(slot.inert).toBe(false)
  })

  it("creates a direct default slot without moving a nested slot", () => {
    const appendix = editor.appendix
    Array.from(appendix.children)
      .filter(element => element.localName === "slot" && !element.hasAttribute("name"))
      .forEach(element => element.remove())
    const container = document.createElement("div")
    const nested = document.createElement("slot")
    container.append(nested)
    editor.addAppendix(container)

    const refreshed = editor.appendix
    const directSlots = Array.from(refreshed.children).filter(element => (
      element.localName === "slot" && !element.hasAttribute("name")
    ))

    expect(directSlots).toHaveLength(1)
    expect(nested.parentElement).toBe(container)
    container.remove()
  })
})

describe("DOMEditor serialization", () => {
  it("uses a CDN stock theme only for standard HTML exports", async () => {
    const theme = documentTheme("water")!
    const style = document.createElement("style")
    style.setAttribute("data-ww-theme", theme.value)
    style.textContent = theme.source
    document.head.append(style)
    const editor = new DOMEditor()
    try {
      for(const html of [editor.toHTML(), await editor.serializeHTML()]) {
        const parsed = new DOMParser().parseFromString(html, "text/html")
        expect(parsed.head.querySelector('link[data-ww-theme="water"]')?.getAttribute("href")).toContain("/dist/document-themes/water.css")
        expect(parsed.head.querySelector('style[data-ww-theme="water"]')).toBeNull()
      }
      const offline = new DOMParser().parseFromString(await editor.serializeHTML(true), "text/html")
      expect(offline.head.querySelector('style[data-ww-theme="water"]')?.textContent).toBe(theme.source)
      expect(offline.head.querySelector('link[data-ww-theme="water"]')).toBeNull()
      expect(style.isConnected).toBe(true)
      expect(style.textContent).toBe(theme.source)
    }
    finally { editor.destroy(); style.remove() }
  })

  it("updates the legacy table picture rule when saving a bundled theme", async () => {
    const previousSource = `@layer webwriter-theme {
  /* Pictures in cells need the same sizing box in editing and reading mode. */
  :where(td, th) picture {
    display: block;
    width: 100%;
    height: auto;
  }
}
td picture.custom { display: block; }`
    const theme = document.createElement("style")
    theme.setAttribute("data-ww-theme", "base")
    theme.textContent = previousSource
    document.head.append(theme)
    const editor = new DOMEditor()
    try {
      const saved = new DOMParser().parseFromString(await editor.serializeHTML(), "text/html")
      expect(saved.head.querySelector("style[data-ww-theme]")?.textContent).toBe(
        previousSource.replace("display: block;", "display: inline-block;")
      )
      expect(theme.textContent).toBe(previousSource)
    }
    finally { editor.destroy(); theme.remove() }
  })

  it("does not construct widgets while serializing an inert clipboard fragment", () => {
    let constructions = 0
    const tag = "domeditor-serialization-probe"
    if(!customElements.get(tag)) {
      customElements.define(tag, class extends HTMLElement {
        constructor() {
          super()
          constructions++
        }
      })
    }
    document.body.innerHTML = `<${tag}>Copied</${tag}>`
    const source = document.body.firstElementChild!
    const fragment = getInertDocument(document).createDocumentFragment()
    fragment.append(cloneInert(source, true))
    const editor = new DOMEditor()
    const baseline = constructions

    const {html} = editor.serializeClipboardFragment(fragment)

    expect(html).toBe(`<${tag}>Copied</${tag}>`)
    expect(constructions).toBe(baseline)
    editor.destroy()
  })
})

describe("widget shadow interactions", () => {
  let editor: DOMEditor

  beforeAll(() => editor = new DOMEditor())
  afterAll(() => editor.destroy())

  it("keeps typing inside a selected widget without cancelling the widget", async () => {
    const widget = document.createElement("interactive-widget")
    const input = document.createElement("input")
    widget.attachShadow({mode: "open"}).append(input)
    document.body.append(widget)
    const propagated = vi.fn()
    document.addEventListener("keydown", propagated)

    input.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      composed: true,
      cancelable: true,
    }))
    input.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, composed: true}))
    input.click()
    input.focus()
    await Promise.resolve()
    expect(hasPresentationState(widget, "element-selected")).toBe(true)

    const event = new KeyboardEvent("keydown", {
      key: "a",
      ctrlKey: true,
      bubbles: true,
      composed: true,
      cancelable: true,
    })
    input.dispatchEvent(event)

    expect(propagated).toHaveBeenCalledWith(event)
    expect(event.defaultPrevented).toBe(false)
    expect(hasPresentationState(widget, "element-selected")).toBe(true)
    expect(widget.shadowRoot?.activeElement).toBe(input)
    document.removeEventListener("keydown", propagated)
    widget.remove()
  })

  it("keeps inactive widget scrolls from reaching the widget while the editor observes them", async () => {
    const widget = document.createElement("scrolling-widget")
    const scroller = document.createElement("div")
    widget.attachShadow({mode: "open"}).append(scroller)
    document.body.append(widget)
    const renderPresence = vi.spyOn(editor.features.collaboration, "renderPresence")
    const widgetScroll = vi.fn()
    scroller.addEventListener("scroll", widgetScroll)

    scroller.dispatchEvent(new Event("scroll", {bubbles: true, composed: true}))
    // Presence is repositioned once per frame.
    await new Promise(resolve => requestAnimationFrame(resolve))

    expect(renderPresence).toHaveBeenCalled()
    expect(widgetScroll).not.toHaveBeenCalled()
    renderPresence.mockRestore()
    widget.remove()
  })

  it("keeps authored-document shortcuts out of the editor's shadow appendix", () => {
    const button = document.createElement("button")
    editor.appendix.append(button)

    const event = new KeyboardEvent("keydown", {
      key: "a",
      ctrlKey: true,
      bubbles: true,
      composed: true,
      cancelable: true,
    })
    button.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    button.remove()
  })

  it("continues to handle a widget's slotted light-DOM content", () => {
    const widget = document.createElement("slotted-widget")
    const content = document.createElement("p")
    content.textContent = "Slotted content"
    widget.attachShadow({mode: "open"}).append(document.createElement("slot"))
    widget.append(content)
    document.body.append(widget)

    const event = new KeyboardEvent("keydown", {
      key: "a",
      ctrlKey: true,
      bubbles: true,
      composed: true,
      cancelable: true,
    })
    content.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    widget.remove()
  })
})

describe("breadcrumb positioning", () => {
  it("shows Popup and its parts as selectable breadcrumb elements", () => {
    document.body.innerHTML = '<div class="ww-popup"><button type="button" popovertarget="note">Open</button><!--keep--><div id="note" popover="auto"><p>Content</p></div></div><p>Outside</p>'
    const editor = new DOMEditor()
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    const detail = () => {
      postMessage.mockClear()
      editor.postSelectionPath()
      return postMessage.mock.calls.find(([message]) => message.type === selectionChangeEvent)![0].detail as SelectionChangeDetail
    }
    try {
      $.move(document.querySelector('[popover] p')!.firstChild!, 1)
      const content = detail()
      expect(content.path.map(item => item.name)).toEqual(["Document", "Popup", "Popup Content", "Paragraph"])
      expect(content.path[1].path).toEqual([0, 0])
      expect(content.selectedElementTypes?.map(group => group.element.name)).toEqual(["Popup", "Popup Content", "Paragraph"])
      expect(content.selectedElementTypes?.[0].element.path).toEqual([0, 0])
      editor.features.selection.actions.selectElementTypes({type: "selectElementTypes", selectionTypes: [
        {localName: "button", namespaceURI: "http://www.w3.org/1999/xhtml", path: [0, 0]},
      ]})
      expect($.selectedElement).toBe(document.querySelector("button"))
      $.move(document.querySelector('[popover] p')!.firstChild!, 1)
      editor.features.selection.actions.selectElementTypes({type: "selectElementTypes", selectionTypes: [
        {localName: "div", namespaceURI: "http://www.w3.org/1999/xhtml", path: [0, 2]},
      ]})
      expect(detail().element).toMatchObject({name: "Popup Content", path: [0, 2]})
      $.selectElement(document.querySelector("button")!)
      const toggle = detail()
      expect(toggle.path.map(item => item.name)).toEqual(["Document", "Popup"])
      expect(toggle.element).toMatchObject({name: "Popup", path: [0, 0]})
      $.selectElement(document.querySelector('[popover]')!)
      expect(detail().element).toMatchObject({name: "Popup Content", path: [0, 2]})
      editor.features.selection.actions.selectNode({type: "selectNode", path: [0]})
      expect(detail().element).toMatchObject({name: "Popup", path: [0, 0]})
      document.querySelector("body > p")!.remove()
      editor.features.selection.actions.selectNode({type: "selectNode", path: [0]})
      expect(detail().element).toMatchObject({name: "Popup", path: [0, 0]})
    }
    finally {
      editor.destroy()
      postMessage.mockRestore()
      document.body.replaceChildren()
    }
  })

  it("projects individually selectable hotspot popups beneath their image without moving content", () => {
    document.body.innerHTML = '<section><picture><img src="plan.png" usemap="#plan"></picture></section><map name="plan"><span><!--keep--><area popovertarget="one"><area interestfor="two"></span></map><section><div id="one" popover><p>One</p></div><div id="two" popover><p>Two</p></div></section>'
    const editor = new DOMEditor()
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    const detail = () => {
      postMessage.mockClear()
      editor.postSelectionPath()
      return postMessage.mock.calls.find(([message]) => message.type === selectionChangeEvent)![0].detail as SelectionChangeDetail
    }
    try {
      const before = editor.toHTML(true)
      $.selectElement(document.querySelector("picture")!)
      expect(detail().selectedElementTypes?.filter(group => group.element.name === "Popup").map(group => group.element.path)).toEqual([[2], [3]])
      editor.features.selection.actions.selectElementTypes({type: "selectElementTypes", selectionTypes: [
        {localName: "div", namespaceURI: "http://www.w3.org/1999/xhtml", path: [3]},
      ]})
      expect($.selectedElement).toBe(document.getElementById("two"))
      expect(detail().element).toMatchObject({name: "Popup", path: [3]})
      expect(editor.features.manipulation.getStyleState().target?.popupRole).toBe("content")
      $.move(document.querySelector("#two p")!.firstChild!, 1)
      expect(detail().path.map(item => [item.name, item.path])).toEqual([
        ["Document", []], ["Image", [0]], ["Popup", [3]], ["Paragraph", [3, 0]],
      ])
      expect(editor.toHTML(true)).toBe(before)
      document.querySelector("map")!.remove()
      expect(detail().path.some(item => item.name === "Image" || item.name === "Popup")).toBe(false)
    }
    finally { editor.destroy(); postMessage.mockRestore(); document.body.replaceChildren() }
  })

  it("shows inline Popup Content in the breadcrumb while editing its text", () => {
    document.body.innerHTML = '<p>Before <span class="ww-popup"><button type="button" popovertarget="note">Open</button><span id="note" popover="auto">Content</span></span> after</p>'
    const editor = new DOMEditor()
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    try {
      $.move(document.querySelector('[popover]')!.firstChild!, 2)
      editor.postSelectionPath()
      const detail = postMessage.mock.calls.find(([message]) => message.type === selectionChangeEvent)![0].detail as SelectionChangeDetail
      expect(detail.path.map(item => item.name)).toEqual(["Document", "Paragraph", "Popup", "Popup Content"])
      expect(detail.path[2].path).toEqual([0, 1, 0])
      expect(detail.selectedElementTypes?.map(item => item.element.name)).toEqual(["Paragraph", "Popup", "Popup Content"])
      expect(detail.selectedElementTypes?.[1].element.path).toEqual([0, 1, 0])
      $.move(document.querySelector('.ww-popup')!, 0)
      postMessage.mockClear()
      editor.postSelectionPath()
      const boundary = postMessage.mock.calls.find(([message]) => message.type === selectionChangeEvent)![0].detail as SelectionChangeDetail
      expect(boundary.path.map(item => item.name)).toEqual(["Document", "Paragraph", "Popup"])
      editor.features.selection.actions.selectNode({type: "selectNode", path: [0, 1, 1]})
      postMessage.mockClear()
      editor.postSelectionPath()
      const selected = postMessage.mock.calls.find(([message]) => message.type === selectionChangeEvent)![0].detail as SelectionChangeDetail
      expect(selected.element?.name).toBe("Popup Content")
    }
    finally { editor.destroy(); postMessage.mockRestore(); document.body.replaceChildren() }
  })
  it("shows externally linked Popup Content under the inline Popup in the breadcrumb", () => {
    document.body.innerHTML = '<p>Before <span class="ww-popup"><button popovertarget="note">Open</button></span> after</p><div class="ww-popup-content" id="note" role="dialog" popover="auto"><p>Content</p></div>'
    const editor = new DOMEditor()
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    try {
      $.move(document.querySelector(".ww-popup-content p")!.firstChild!, 2)
      editor.postSelectionPath()
      const detail = postMessage.mock.calls.find(([message]) => message.type === selectionChangeEvent)![0].detail as SelectionChangeDetail
      expect(detail.path.map(item => item.name)).toEqual(["Document", "Paragraph", "Popup", "Popup Content", "Paragraph"])
    }
    finally { editor.destroy(); postMessage.mockRestore(); document.body.replaceChildren() }
  })
  it("serializes an older inline popup with a flow paragraph as valid preview HTML", () => {
    const id = "popup-11111111-1111-4111-8111-111111111111"
    document.body.innerHTML = `<p>Before <span class="ww-popup"><button popovertarget="${id}">Open</button><span id="${id}" popover="auto"></span></span> after</p>`
    const content = document.querySelector("[popover]")!
    const paragraph = document.createElement("p")
    paragraph.textContent = "Body"
    content.append(paragraph)
    const editor = new DOMEditor()
    try {
      const output = new DOMParser().parseFromString(editor.toHTML(), "text/html")
      expect(output.querySelector("p > .ww-popup button")?.textContent).toBe("Open")
      expect(output.querySelector(".ww-popup-content[popover] > p")?.textContent).toBe("Body")
      expect(output.querySelector(".ww-popup-content")?.parentElement).toBe(output.body)
      expect(document.querySelector(".ww-popup > [popover] > p")?.textContent).toBe("Body")
    }
    finally { editor.destroy(); document.body.replaceChildren() }
  })
  it("publishes selection state once for all reactions to one change and skips an unchanged repeat", async () => {
    document.body.innerHTML = "<p>one</p><p>two</p>"
    const editor = new DOMEditor()
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    const posted = () => postMessage.mock.calls.map(([message]) => message.type as string)
      .filter(type => [selectionChangeEvent, "dom-editor-mark-state-change", "dom-editor-comment-state-change"].includes(type))
    try {
      const [first, second] = document.querySelectorAll("p")
      $.move(first.firstChild!, 1)
      await Promise.resolve()
      await Promise.resolve()
      postMessage.mockClear()

      // The mark, selection and comment features and the selection listener
      // each react to the same edit.
      $.move(second.firstChild!, 2)
      editor.queueSelectionState({mark: true, path: true})
      editor.queueSelectionState({path: true})
      editor.queueSelectionState({comment: true, path: true})
      editor.queueSelectionState({mark: true, comment: true, path: true})
      expect(posted()).toEqual([])
      await Promise.resolve()
      const types = posted()
      expect(types.filter(type => type === selectionChangeEvent)).toHaveLength(1)
      expect(types.filter(type => type === "dom-editor-mark-state-change").length).toBeLessThanOrEqual(1)
      expect(types.filter(type => type === "dom-editor-comment-state-change").length).toBeLessThanOrEqual(1)
      // The selection path remains the final update of a change.
      expect(types.at(-1)).toBe(selectionChangeEvent)

      postMessage.mockClear()
      editor.queueSelectionState({mark: true, comment: true, path: true})
      await Promise.resolve()
      expect(posted()).toEqual([])

      // A command's own post always reaches the host.
      editor.postSelectionPath()
      expect(posted()).toEqual([selectionChangeEvent])

      postMessage.mockClear()
      editor.queueSelectionState({path: true})
      editor.destroy()
      await Promise.resolve()
      expect(posted()).toEqual([])
    }
    finally { editor.destroy(); document.body.replaceChildren() }
  })
  it("keeps the active breadcrumb after a section changes to a paragraph selection", async () => {
    document.body.innerHTML = "<blockquote><p>one</p><p>two</p></blockquote>"
    const editor = new DOMEditor()
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    try {
      editor.features.selection.actions.selectSection({type: "selectSection", path: [0]})
      editor.postMarkState()
      await Promise.resolve()
      editor.features.selection.actions.selectNode({type: "selectNode", path: [0, 0]})
      editor.postSelectionPath()
      postMessage.mockClear()
      editor.queueSelectionState({mark: true, path: true})
      await Promise.resolve()
      const updates = postMessage.mock.calls.map(([message]) => message)
        .filter(message => message.type === selectionChangeEvent || message.type === "dom-editor-mark-state-change")
      expect(updates.at(-1)).toMatchObject({type: selectionChangeEvent, detail: {nodeSelected: true}})
    }
    finally { editor.destroy(); document.body.replaceChildren() }
  })
  it("posts DOM-derived type projections for an explicit spatial selection", () => {
    document.body.innerHTML = '<p title="shared" style="color: red; width: 10px">one</p><p title="shared" style="color: red; width: 20px">two</p><img alt="diagram"><p title="outside">outside</p>'
    const editor = new DOMEditor()
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    try {
      expect(editor.setDocumentLayout("canvas", "document")).toBe(true)
      const paragraphs = document.querySelectorAll("p")
      $.selectElements([paragraphs[0], paragraphs[1], document.querySelector("img")!])
      const expected = editor.features.manipulation.getSelectedElementTypes()

      postMessage.mockClear()
      editor.postSelectionPath()

      const message = postMessage.mock.calls.find(([message]) => message.type === selectionChangeEvent)![0]
      expect(isSelectionChangeMessage(message)).toBe(true)
      const detail = message.detail as SelectionChangeDetail
      expect(detail.selectedElementTypes).toEqual(expected)
      expect(detail.selectedElementTypes?.[0]).toMatchObject({element: {localName: "p"}, count: 2})
      expect(detail.selectedElementTypes?.[1].count).toBe(1)
      expect(detail.selectedElementTypes?.[0].element.attributes).toMatchObject({title: "shared"})
      expect(detail.selectedElementTypes?.[0].style.inline.color).toEqual({value: "red", priority: ""})
      expect(detail.selectedElementTypes?.[0].style.inline).not.toHaveProperty("width")
    }
    finally {
      editor.destroy()
      postMessage.mockRestore()
      document.body.replaceChildren()
      document.body.className = ""
    }
  })

  it("posts element groups when a range covers all document content", () => {
    document.body.innerHTML = '<p>one</p><!--keep--><p>two</p><demo-widget></demo-widget>'
    const editor = new DOMEditor()
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    try {
      $.selectRange(document.body, 0, document.body, document.body.childNodes.length)
      editor.features.selection.processSelection()
      postMessage.mockClear()
      editor.postSelectionPath()
      const detail = postMessage.mock.calls.find(([message]) => message.type === selectionChangeEvent)![0].detail as SelectionChangeDetail
      expect(detail.selectedElementTypes?.map(group => [group.element.localName, group.count])).toEqual([["p", 2], ["demo-widget", 1]])
      expect(detail.nodeSelected).not.toBe(true)
    }
    finally { editor.destroy(); postMessage.mockRestore(); document.body.replaceChildren() }
  })

  it("omits figure wrappers from the breadcrumb while retaining captions, media, and quote metadata", () => {
    document.body.className = ""
    document.body.innerHTML = '<blockquote><figure><img src="image.png"><figcaption>Caption</figcaption></figure><figure></figure></blockquote>'
    const editor = new DOMEditor()
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    const readPath = () => {
      postMessage.mockClear()
      editor.postSelectionPath()
      return (postMessage.mock.calls.find(([message]) => message.type === selectionChangeEvent)![0].detail as SelectionChangeDetail).path
    }
    try {
      $.move(document.querySelector("figcaption")!.firstChild!, 2)
      const caption = readPath()
      expect(caption.map(item => item.name)).toEqual(["Document", "Image"])
      expect(caption.flatMap(item => item.sections ?? []).map(section => section.type)).toEqual(["blockquote"])
      expect(caption.at(-1)?.path).toEqual([0, 0])
      $.selectElement(document.querySelector("img")!)
      const image = readPath()
      expect(image.map(item => item.name)).toContain("Image")
      expect(image.at(-1)?.imageMap).toBeUndefined()
      const authoredImage = document.querySelector("img")!
      authoredImage.setAttribute("usemap", "#plan")
      const map = document.createElement("map")
      map.name = "plan"
      document.body.append(map)
      expect(readPath().at(-1)?.imageMap).toBe(true)
      map.remove()
      expect(readPath().at(-1)?.imageMap).toBeUndefined()
      expect(image.flatMap(item => [item.name, ...(item.sections ?? []).map(section => section.name)])).not.toContain("Figure")
      $.selectElement(document.querySelectorAll("figure")[1])
      const empty = readPath()
      expect(empty.flatMap(item => [item.name, ...(item.sections ?? []).map(section => section.name)])).not.toContain("Figure")
      expect(document.querySelectorAll("figure")).toHaveLength(2)
    }
    finally {
      editor.destroy()
      postMessage.mockRestore()
      document.body.replaceChildren()
    }
  })

  it("omits summary from the breadcrumb while its text is edited", () => {
    document.body.innerHTML = '<details><summary style="position: relative; left: 2px">Title</summary><p>Body</p></details>'
    const editor = new DOMEditor()
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    try {
      $.move(document.querySelector("summary")!.firstChild!, 2)
      editor.postSelectionPath()
      const detail = postMessage.mock.calls.find(([message]) => message.type === selectionChangeEvent)![0].detail as SelectionChangeDetail
      expect(detail.path.map(item => item.path)).toEqual([[], [0]])
    }
    finally {
      editor.destroy()
      postMessage.mockRestore()
      document.body.replaceChildren()
    }
  })

  const withSelection = (html: string, check: (editor: DOMEditor, readPath: () => SelectionChangeDetail["path"]) => void) => {
    document.body.innerHTML = html
    const editor = new DOMEditor()
    const target = document.getElementById("target")!
    const parent = target.parentNode!
    const index = Array.from(parent.childNodes).indexOf(target)
    $.selectRange(parent, index, parent, index + 1)
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    const readPath = () => {
      postMessage.mockClear()
      editor.postSelectionPath()
      return (postMessage.mock.calls.find(([message]) => message.type === selectionChangeEvent)![0].detail as SelectionChangeDetail).path
    }
    try { check(editor, readPath) }
    finally {
      editor.destroy()
      postMessage.mockRestore()
      document.body.replaceChildren()
    }
  }

  it.each(["absolute", "fixed"])("finds the actual %s anchor across irregular and custom-element nesting", position => {
    withSelection(`<blockquote style="transform: translateX(0)">text<!--keep--><custom-wrapper><span><p id="target" style="position: ${position}">Text</p></span></custom-wrapper></blockquote>`, (editor, readPath) => {
      const authoredHTML = editor.toHTML(true)
      const path = readPath()
      expect(path.flatMap(item => item.sections ?? []).find(section => section.path.join() === "0")?.positionAnchor).toBe(true)
      expect(path.at(-1)).toMatchObject({path: [0, 2, 0, 0], position})
      expect(path.at(-1)?.positionAnchor).toBeUndefined()
      expect(path[0].positionAnchor).toBeUndefined()
      expect(editor.toHTML(true)).toBe(authoredHTML)
      expect(document.body.querySelector("sup, .position-icons")).toBeNull()
    })
  })

  it.each(["absolute", "fixed"])("uses Document for the %s viewport anchor", position => {
    withSelection(`<p id="target" style="position: ${position}">Text</p>`, (_editor, readPath) => {
      expect(readPath()).toMatchObject([
        {path: [], positionAnchor: true},
        {path: [0], position},
      ])
    })
  })

  it.each(["img", "figure", "blockquote", "custom-widget"])("marks a filled %s without reporting viewport positioning as authored placement", tag => {
    const content = tag === "figure" ? '<img>' : tag === "blockquote" ? '<p>Inside</p>' : ''
    withSelection(`<${tag} id="target" role="document" style="position:absolute;float:left">${content}</${tag}>`, (_editor, readPath) => {
      const path = readPath()
      expect(path.at(-1)).toMatchObject({path: [0], fillViewport: true})
      expect(path.every(item => !item.position && !item.positionAnchor && !item.float)).toBe(true)
      document.getElementById("target")!.removeAttribute("role")
      const restored = readPath()
      expect(restored.at(-1)?.fillViewport).toBeUndefined()
      expect(restored.flatMap(item => [item, ...(item.sections ?? [])]).find(item => item.path.join() === "0")?.position).toBe("absolute")
    })
  })

  it.each(["left", "right"])("includes an authored %s float in the selection path", side => {
    withSelection(`<p id="target" style="float: ${side}">Text</p>`, (_editor, readPath) => {
      expect(readPath().at(-1)?.float).toBe(`far-${side}`)
    })
  })

  it("preserves an authored float when responsive CSS computes to none", () => {
    withSelection(`<style>.responsive { float: none !important }</style><p id="target" class="responsive" style="float: left">Text</p>`, (_editor, readPath) => {
      expect(getComputedStyle(document.getElementById("target")!).float).toBe("none")
      expect(readPath().at(-1)?.float).toBe("far-left")
    })
  })

  it("reports a left float forced right by the responsive lane without changing authored HTML", () => {
    withSelection('<style>.responsive {float: right !important; --ww-responsive-float: right}</style><p id="target" class="responsive" style="float: left">Text</p>', (editor, readPath) => {
      const target = document.getElementById("target")!
      const before = editor.toHTML(true)
      expect(readPath().at(-1)).toMatchObject({float: "far-left", floatForcedRight: true})
      expect(editor.features.manipulation.getStyleState(["float"], target).context.floatLeftForcedRight).toBe(true)
      target.classList.remove("responsive")
      expect(readPath().at(-1)?.floatForcedRight).toBeUndefined()
      target.classList.add("responsive")
      expect(editor.toHTML(true)).toBe(before)
    })
  })

  it.each(["p", "custom-widget"])("reports a responsive right float in normal flow for %s without changing authored HTML", tag => {
    withSelection(`<style>.responsive {float: none !important; --ww-responsive-float: none}</style><${tag} id="target" class="responsive" style="float: right">Text</${tag}>`, (editor, readPath) => {
      const target = document.getElementById("target")!
      const before = editor.toHTML(true)
      expect(readPath().at(-1)).toMatchObject({float: "far-right", floatRightInFlow: true})
      expect(editor.features.manipulation.getStyleState(["float"], target).context.floatRightInFlow).toBe(true)
      target.classList.remove("responsive")
      expect(readPath().at(-1)?.floatRightInFlow).toBeUndefined()
      expect(editor.features.manipulation.getStyleState(["float"], target).context.floatRightInFlow).toBe(false)
      target.classList.add("responsive")
      expect(editor.toHTML(true)).toBe(before)
    })
  })

  it.each(["relative", "sticky"])("marks the %s element's own normal-flow anchor", position => {
    withSelection(`<blockquote><p id="target" style="position: ${position}; top: 8px">Text</p></blockquote>`, (_editor, readPath) => {
      const path = readPath()
      expect(path.at(-1)).toMatchObject({position, positionAnchor: true})
      expect(path.slice(0, -1).every(item => !item.positionAnchor)).toBe(true)
    })
  })

  it.each(["", "inset: auto", "inset: 0", "top: 0px; right: auto; bottom: 0%; left: -0px"])("omits relative positioning without an offset: %s", offsets => {
    withSelection(`<blockquote style="position: relative"><span style="position: relative"><custom-widget id="target" style="position: relative; ${offsets}">Text</custom-widget></span></blockquote>`, (editor, readPath) => {
      const authoredHTML = editor.toHTML(true)
      const path = readPath()
      expect(path.map(item => item.path)).toEqual([[], [0, 0, 0]])
      expect(path.flatMap(item => [item, ...(item.sections ?? [])]).every(item => !item.position && !item.positionAnchor)).toBe(true)
      expect(editor.toHTML(true)).toBe(authoredHTML)
    })
  })

  it.each(["top: 4px", "right: -4px", "bottom: 0.5px", "left: -0.5px"])("updates relative positioning indicators as offsets change: %s", offsets => {
    withSelection('<p id="target" style="position: relative">Text</p>', (_editor, readPath) => {
      const target = document.getElementById("target")!
      expect(readPath().at(-1)?.position).toBeUndefined()
      target.style.cssText = `position: relative; ${offsets}`
      expect(readPath().at(-1)).toMatchObject({position: "relative", positionAnchor: true})
      target.style.cssText = "position: relative; inset: 0"
      expect(readPath().at(-1)?.position).toBeUndefined()
      expect(readPath().at(-1)?.positionAnchor).toBeUndefined()
    })
  })

  it("keeps a relative element without an offset as an absolute child's anchor", () => {
    withSelection('<blockquote style="position: relative; inset: 0"><p id="target" style="position: absolute">Text</p></blockquote>', (_editor, readPath) => {
      const section = readPath().at(-1)?.sections?.[0]
      expect(section?.position).toBeUndefined()
      expect(section?.positionAnchor).toBe(true)
    })
  })

  it("keeps anchors on quote labels and exposes otherwise hidden inline anchors", () => {
    withSelection('<blockquote style="position: relative"><span style="transform: translateX(0)"><p id="target" style="position: absolute">Text</p></span></blockquote>', (_editor, readPath) => {
      const path = readPath()
      expect(path[1]).toMatchObject({
        path: [0, 0], positionAnchor: true,
        sections: [{path: [0]}],
      })
      expect(path[1].sections?.[0].position).toBeUndefined()
      expect(path[1].sections?.[0].positionAnchor).toBeUndefined()
      expect(path.at(-1)).toMatchObject({position: "absolute"})
    })
  })

  it("recomputes positioning after style changes and removal of the selected element", () => {
    withSelection('<blockquote style="position: relative"><p id="target" style="position: absolute">Text</p></blockquote>', (_editor, readPath) => {
      expect(readPath()[1].sections?.[0].positionAnchor).toBe(true)
      const target = document.getElementById("target")!
      target.style.position = "fixed"
      expect(readPath()[0].positionAnchor).toBe(true)
      target.style.position = "static"
      expect(readPath().at(-1)?.position).toBeUndefined()
      expect(readPath()[0].positionAnchor).toBeUndefined()
      target.remove()
      expect(readPath().some(item => item.position === "fixed" || item.position === "absolute")).toBe(false)
    })
  })
})

describe("appendix hit testing", () => {
  it("makes editor UI transparent only while resolving a hit test", () => {
    const editor = new DOMEditor()
    try {
      const rules = () => editor.appendix.adoptedStyleSheets.map(sheet => Array.from(sheet.cssRules).map(rule => rule.cssText).join("\n")).join("\n")
      const before = rules()
      expect(editor.hitTestBeneathAppendix(() => rules())).toMatch(/pointer-events:\s*none\s*!important/)
      expect(rules()).toBe(before)
      expect(() => editor.hitTestBeneathAppendix(() => { throw new Error("hit test failed") })).toThrow("hit test failed")
      expect(rules()).toBe(before)
    }
    finally { editor.destroy() }
  })
})

describe("bridge origin binding", () => {
  it("leaves frame controls to the frame host listener", () => {
    const bridgeNonce = "0123456789abcdef"
    const editor = new DOMEditor({bridgeNonce})
    try {
      expect(() => window.dispatchEvent(new MessageEvent("message", {data: {
        type: editorFrameControlMessage, command: "focus", bridgeNonce,
      }}))).not.toThrow()
      expect(() => window.dispatchEvent(new MessageEvent("message", {data: {
        type: "unregistered-action", bridgeNonce,
      }}))).toThrow("No handler registered")
    }
    finally { editor.destroy() }
  })

  it("posts bridge events to the verified initialization origin", () => {
    const bridgeOrigin = "https://editor-host.example"
    const bridgeNonce = "0123456789abcdef"
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    const editor = new DOMEditor({bridgeOrigin, bridgeNonce})

    editor.postPresence([])

    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: "dom-editor-presence-change",
      bridgeNonce,
    }), bridgeOrigin)
    editor.destroy()
    postMessage.mockRestore()
  })

  it("posts actions through the authenticated parent bridge", () => {
    const bridgeOrigin = "https://editor-host.example"
    const bridgeNonce = "0123456789abcdef"
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    const editor = new DOMEditor({bridgeOrigin, bridgeNonce})

    editor.postAction({type: "undo"})

    expect(postMessage).toHaveBeenCalledWith({type: "undo", bridgeNonce}, bridgeOrigin)
    editor.destroy()
    postMessage.mockRestore()
  })

  it("publishes one final selection for a shape insertion and ignores relayed keyboard input", async () => {
    document.body.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 400"></svg>'
    const editor = new DOMEditor({bridgeNonce: "0123456789abcdef"})
    editor.features.selection.captureElement(document.querySelector("svg")!)
    await new Promise(resolve => setTimeout(resolve, 0))
    const post = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    try {
      const capture = vi.spyOn(editor.features.selection, "captureElement")
      window.dispatchEvent(new MessageEvent("message", {data: {
        type: "addGraphicShape", shape: "rectangle", requestId: "shape", bridgeNonce: editor.trustedScriptNonce,
      }}))
      await Promise.resolve()
      expect(capture).not.toHaveBeenCalled()
      expect(post.mock.calls.filter(([message]) => message.type === selectionChangeEvent)).toHaveLength(1)
      expect(post).toHaveBeenCalledWith(expect.objectContaining({type: executeCompleteEvent, detail: {requestId: "shape", result: undefined}}), window.location.origin)
      expect(() => window.dispatchEvent(new MessageEvent("message", {data: {
        type: shapeKeyboardInputEvent, bridgeNonce: editor.trustedScriptNonce,
      }}))).not.toThrow()
    }
    finally { editor.destroy(); post.mockRestore() }
  })

  it("returns selected styles without reposting an unchanged selection", async () => {
    document.body.innerHTML = '<p style="padding: 8px">One</p><p style="padding: 16px">Two</p>'
    const editor = new DOMEditor({bridgeNonce: "0123456789abcdef"})
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    try {
      for(const [index, paragraph] of Array.from(document.querySelectorAll("p")).entries()) {
        const text = paragraph.firstChild!
        document.getSelection()!.setBaseAndExtent(text, 0, text, 0)
        // Let the changed selection and initial DOM observation settle before the read.
        await new Promise(resolve => setTimeout(resolve, 0))
        postMessage.mockClear()
        window.dispatchEvent(new MessageEvent("message", {data: {
          type: "getStyleState", properties: ["padding"], requestId: `style-${index}`,
          bridgeNonce: editor.trustedScriptNonce,
        }}))
        await Promise.resolve()
        expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
          type: executeCompleteEvent,
          detail: {requestId: `style-${index}`, result: expect.objectContaining({
            inline: expect.objectContaining({padding: {value: paragraph.style.padding, priority: ""}}),
          })},
        }), window.location.origin)
        expect(postMessage.mock.calls.some(([message]) => message.type === selectionChangeEvent)).toBe(false)
      }
    }
    finally {
      editor.destroy()
      postMessage.mockRestore()
    }
  })

  it("opens attribution through the bridge without projecting its appendix input as a document selection", async () => {
    document.body.innerHTML = "<p>Hello</p>"
    const editor = new DOMEditor({bridgeNonce: "0123456789abcdef"})
    const text = document.querySelector("p")!.firstChild!
    document.getSelection()!.setBaseAndExtent(text, 0, text, 0)
    await new Promise(resolve => setTimeout(resolve, 0))
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    try {
      window.dispatchEvent(new MessageEvent("message", {data: {
        type: "openAttribution", requestId: "attribution", bridgeNonce: editor.trustedScriptNonce,
      }}))
      await Promise.resolve()
      expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
        type: executeCompleteEvent, detail: {requestId: "attribution", result: true},
      }), window.location.origin)
      expect(postMessage.mock.calls.some(([message]) => message.type === selectionChangeEvent)).toBe(false)
      expect(editor.appendix.querySelector<HTMLElement>(".popup")!.hidden).toBe(false)
    }
    finally { editor.destroy(); postMessage.mockRestore() }
  })

  it("returns selected HTML without reposting an unchanged selection", async () => {
    document.body.innerHTML = "<p>Hello world</p>"
    const text = document.querySelector("p")!.firstChild!
    document.getSelection()!.setBaseAndExtent(text, 0, text, 5)
    const bridgeNonce = "0123456789abcdef"
    const editor = new DOMEditor({bridgeNonce})
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)

    window.dispatchEvent(new MessageEvent("message", {data: {
      type: "beginHTMLSelectionEdit",
      requestId: "html-source",
      bridgeNonce,
    }}))

    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: executeCompleteEvent,
      detail: {requestId: "html-source", result: {html: "<p>Hello world</p>"}},
    }), window.location.origin))
    expect(postMessage.mock.calls.some(([message]) => message.type === selectionChangeEvent)).toBe(false)

    editor.getActionHandler("discardHTMLSelectionEdit")({type: "discardHTMLSelectionEdit"})
    editor.destroy()
    postMessage.mockRestore()
  })
})

describe("command normalization boundaries", () => {
  it("keeps unrelated figure content unchanged while normalizing its caption", () => {
    document.body.innerHTML = '<figure><p><b>one</b><b>two</b></p><figcaption>Caption</figcaption></figure>'
    const editor = new DOMEditor()
    try {
      const content = document.querySelector("p")!, marks = Array.from(content.children)
      const caption = document.querySelector("figcaption")!
      $.move(caption.firstChild!, 3)
      editor.normalizeSurroundingElements(caption)
      expect(Array.from(content.children)).toEqual(marks)
      expect(content.innerHTML).toBe("<b>one</b><b>two</b>")
      expect(caption.isConnected).toBe(true)
    }
    finally { editor.destroy() }
  })

  it("preserves a caption caret when native input leaves a caption-only figure", () => {
    document.body.innerHTML = '<figure><picture><img src="photo.png"></picture><figcaption>Caption</figcaption></figure><p>Outside</p>'
    const editor = new DOMEditor()
    try {
      const figure = document.querySelector("figure")!, caption = document.querySelector("figcaption")!
      const text = caption.firstChild!
      figure.querySelector("picture")!.remove()
      $.move(text, 3)
      caption.dispatchEvent(new InputEvent("input", {inputType: "deleteContentBackward", bubbles: true}))
      expect(document.querySelector("figure, figcaption")).toBeNull()
      expect(document.querySelector("p")!.firstChild).toBe(text)
      expect($.anchor).toBe(text)
      expect($.anchorOffset).toBe(3)
      expect(editor.toHTML(true)).not.toContain("◆")
    }
    finally { editor.destroy() }
  })

  it.each([undefined, [17]])("preserves authored node identity for a style read with properties %s", async properties => {
    document.body.innerHTML = '<p><b>one</b><b>two</b></p><test-widget></test-widget>'
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    const editor = new DOMEditor()
    try {
      const paragraph = document.querySelector("p")!
      const marks = Array.from(paragraph.children)
      const widget = document.querySelector("test-widget")!
      const texts = [document.createTextNode("x"), document.createTextNode("y")]
      widget.append(...texts)
      document.getSelection()!.setBaseAndExtent(document.body, 0, document.body, 1)
      window.dispatchEvent(new MessageEvent("message", {data: {
        type: "getStyleState", properties, requestId: "read-style", bridgeNonce: editor.trustedScriptNonce,
      }}))
      await vi.waitFor(() => expect(postMessage.mock.calls.some(([message]) => message.detail?.requestId === "read-style")).toBe(true))
      expect(Array.from(paragraph.children)).toEqual(marks)
      expect(Array.from(widget.childNodes)).toEqual(texts)
      expect(paragraph.innerHTML).toBe("<b>one</b><b>two</b>")
    }
    finally {
      editor.destroy()
      postMessage.mockRestore()
    }
  })

  it("normalizes only the edited block and leaves widget-owned content intact", () => {
    document.body.innerHTML = '<p id="edited"><b>one</b><b>two</b><test-widget></test-widget></p><p id="other"><b>x</b><b>y</b></p>'
    const editor = new DOMEditor()
    try {
      const edited = document.querySelector("#edited")!
      const widget = document.querySelector("test-widget")!
      const texts = [document.createTextNode("x"), document.createTextNode("y")]
      widget.append(...texts)
      const selection = document.getSelection()!
      selection.setBaseAndExtent(edited.firstChild!.firstChild!, 1, edited.firstChild!.firstChild!, 1)
      editor.normalizeSurroundingElements(edited)
      expect(edited.querySelectorAll("b")).toHaveLength(1)
      expect(Array.from(widget.childNodes)).toEqual(texts)
      expect(document.querySelector("#other")!.innerHTML).toBe("<b>x</b><b>y</b>")
      expect(selection.anchorNode?.textContent).toBe("onetwo")
      expect(selection.anchorOffset).toBe(1)
      selection.setBaseAndExtent(document.body, 0, document.body, 1)
      editor.normalizeSurroundingElements(document.body)
      expect(document.querySelector("#other")!.innerHTML).toBe("<b>x</b><b>y</b>")
    }
    finally { editor.destroy() }
  })

  it("keeps an already normalized native caret without resetting its range", () => {
    document.body.innerHTML = '<section><!--keep--><p>Native typing</p></section>'
    const editor = new DOMEditor()
    try {
      const paragraph = document.querySelector("p")!, text = paragraph.firstChild!
      const selection = document.getSelection()!
      selection.setBaseAndExtent(text, 3, text, 3)
      const restore = vi.spyOn(selection, "setBaseAndExtent")
      editor.normalizeSurroundingElements(paragraph)
      expect(restore).not.toHaveBeenCalled()
      expect(selection.anchorNode).toBe(text)
      expect(selection.anchorOffset).toBe(3)
      restore.mockRestore()
    }
    finally { editor.destroy() }
  })
})

describe("registered editor commands", () => {
  it("resolves only registered names and retains stable handler identity", () => {
    const editor = new DOMEditor()
    try {
      for(const name of ["toString", "constructor", "__proto__", "missing-command"]) {
        expect(editor.getActionHandler(name)).toBeUndefined()
      }
      expect(editor.getActionHandler("getStyleState")).toBe(editor.features.manipulation.actions.getStyleState)
      expect(editor.getActionHandler("getStyleState")).toBe(editor.getActionHandler("getStyleState"))
    }
    finally { editor.destroy() }
  })
})

describe("legacy preformatted blocks", () => {
  it.each([false, true])("imports PRE as styled paragraphs (transfer: %s)", transfer => {
    const editor = new DOMEditor()
    try {
      const {fragment} = editor.parseHTMLFragment('<pre id="sample" style="color: red">  first\n<b>second</b><!--keep--></pre>', transfer)
      expect(fragment.querySelector("pre")).toBeNull()
      const paragraph = fragment.querySelector("p")!
      expect(paragraph.textContent).toBe("  first\nsecond")
      expect(paragraph.style.whiteSpace).toBe("pre-wrap")
      expect(paragraph.style.fontFamily).toBe("monospace")
      expect(paragraph.id).toBe("sample")
      expect(paragraph.querySelector("b")!.textContent).toBe("second")
      expect(paragraph.style.color).toBe(transfer ? "" : "red")
    }
    finally {editor.destroy()}
  })

  it("preserves opened PRE content, inline overrides, and widget-owned content", () => {
    document.body.innerHTML = '<pre id="sample" style="font-family: serif; white-space: break-spaces">  hello\nworld</pre><test-widget><pre>owned</pre></test-widget>'
    const editor = new DOMEditor()
    try {
      const paragraph = document.querySelector<HTMLPreElement>("pre#sample")!
      expect(paragraph).not.toBeNull()
      expect(paragraph.style.fontFamily).toBe("serif")
      expect(paragraph.style.whiteSpace).toBe("break-spaces")
      expect(paragraph.textContent).toBe("  hello\nworld")
      expect(document.querySelector("test-widget pre")!.textContent).toBe("owned")
      expect(editor.toHTML()).toContain('<pre id="sample"')
    }
    finally {editor.destroy()}
  })
})

describe("independent disclosure elements", () => {
  it("preserves opened accordion names and removes them from imported content", () => {
    document.body.innerHTML = '<details name="faq" open><summary>Question</summary><p>Answer</p></details>'
    const editor = new DOMEditor()
    try {
      expect(document.querySelector("details")!.getAttribute("name")).toBe("faq")
      expect(document.querySelector("details")!.open).toBe(true)
      expect(() => editor.features.manipulation.setAuthoredElementAttribute(document.querySelector("details")!, "name", "faq"))
        .toThrow()
      for(const transfer of [false, true]) {
        const {fragment} = editor.parseHTMLFragment('<details name="faq" open><summary>Question</summary><p>Answer</p></details>', transfer)
        const details = fragment.querySelector("details")!
        expect(details.hasAttribute("name")).toBe(false)
        expect(details.open).toBe(true)
        expect(details.querySelector("summary")!.textContent).toBe("Question")
        expect(details.querySelector("p")!.textContent).toBe("Answer")
      }
    }
    finally {editor.destroy()}
  })
})

it("passes a shared editing capability to the document WebSocket", () => {
  document.body.innerHTML = "<p>Shared content</p>"
  const editor = new DOMEditor({syncUrl: "ws://localhost:1234?session=document-saved&share=editing-token"})
  try {
    expect(editor.doc.sessionId).toBe("document-saved")
    expect(new URL(editor.doc.provider!.url).searchParams.get("share")).toBe("editing-token")
    expect(new URL(editor.doc.provider!.url).searchParams.has("session")).toBe(false)
  }
  finally {editor.destroy(); document.body.replaceChildren()}
})
