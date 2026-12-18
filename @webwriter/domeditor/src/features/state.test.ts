// @vitest-environment happy-dom
import {hasPresentationState, presentationStateElements} from "../presentation-state.js"
import {afterEach, describe, expect, it, vi} from "vitest"
import {DOMEditor} from "../domeditor"
import {sharedDOMBody} from "../domdoc"
import type {EditorStateSnapshot} from "../editor-state"
import {restoreOriginalResourceURLs} from "../serialization"
import {aiEditReviewEvent, executeFailureEvent} from "../editor-bridge"
import {markNames} from "../marks"
import * as Y from "yjs"
import {completeAIConversation} from "../ai-client"
import {createAIProvider} from "../ai-provider"
import type {AIChangeOperation} from "../ai-tools"
import {documentLayoutMode} from "../document-layout"
import type {WebWriterPackage} from "../packages"

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

const withAIEditor = async (html: string, run: (editor: DOMEditor) => void | Promise<void>, layoutClass = "") => {
  document.body.className = layoutClass
  document.body.innerHTML = html
  const editor = new DOMEditor()
  try { await run(editor) }
  finally { editor.destroy(); document.body.removeAttribute("class") }
}

const aiElementTarget = (editor: DOMEditor, selector: string) => (
  editor.getActionHandler("inspectAIElements")({type: "inspectAIElements", selector}) as {elements: {target: string}[]}
).elements[0].target

describe("the AI's view of the selection", () => {
  it("includes meaningful selected text in the capabilities overview", async () => {
    const whitespace = " \n\t "
    await withAIEditor(`<h2>Heart</h2><p>The heart has four chambers.${whitespace}Special cells start each beat.</p>`, editor => {
      const capabilities = () => editor.features.state.actions.readAIEditorCapabilities({type: "readAIEditorCapabilities"})
      const selection = document.getSelection()!
      const text = document.querySelector("p")!.firstChild as Text
      const start = text.data.indexOf("Special")
      selection.setBaseAndExtent(text, start, text, text.data.length)
      expect(capabilities()).toMatchObject({selectedText: {text: "Special cells start each beat.", note: expect.stringContaining("read_current_selection")}})
      selection.collapse(text, 3)
      expect(capabilities()).not.toHaveProperty("selectedText")
      selection.setBaseAndExtent(text, start - whitespace.length, text, start)
      expect(selection.toString()).toBe(whitespace)
      expect(capabilities()).not.toHaveProperty("selectedText")
    })
  })
})

describe("protected AI document titles", () => {
  it("checks removals, partial edits and rewrites before either preview or mutation", async () => {
    const title = '<h1 id="topic" lang="en">A <em>living</em> planet</h1>'
    await withAIEditor(title + "<p>Intro</p>", editor => {
      const state = editor.features.state.actions
      const body = state.readAIDocument({type: "readAIDocument"}).target
      const target = aiElementTarget(editor, "h1")
      const text = document.querySelector("em")!.firstChild!
      document.getSelection()!.setBaseAndExtent(text, 0, text, 4)
      const selectionId = state.readAISelection({type: "readAISelection"}).selectionId!
      const changes: AIChangeOperation[] = [
        {type: "remove", target},
        {type: "set_text", target: aiElementTarget(editor, "em"), text: "new"},
        {type: "replace_selection", selectionId, html: "sleep"},
        {type: "set_attributes", target, attributes: {id: null}},
        {type: "set_styles", target, styles: {color: "navy"}},
        {type: "replace_html", target, html: "<h1>A living planet</h1>"},
        {type: "replace_document", target: body, html: "<p>Intro</p>"},
        {type: "set_document_title", target: body, text: "Different"},
      ]
      const before = document.body.innerHTML
      for(const operation of changes) {
        const options = {operations: [operation], preserveTitle: true, diagnostics: true}
        const blocked = {status: "invalid", diagnostics: [{code: "protected_title", operationIndex: 0}]}
        expect(state.checkAIOperations({type: "checkAIOperations", ...options}), operation.type).toMatchObject(blocked)
        expect(state.previewAIOperations({type: "previewAIOperations", editId: "test", summary: "Edit", ...options})).toMatchObject(blocked)
        expect(document.body.innerHTML).toBe(before)
      }
      expect(state.checkAIOperations({type: "checkAIOperations", operations: [changes[1]]}).status).toBe("checked")
      expect(state.checkAIOperations({type: "checkAIOperations", preserveTitle: true, operations: [
        {type: "replace_document", target: body, html: title + "<p>Revised</p>"},
      ]}).status).toBe("checked")
      expect(state.checkAIOperations({type: "checkAIOperations", preserveTitle: true, operations: [
        {type: "remove", target},
        {type: "insert_html", position: "before", target: aiElementTarget(editor, "p"), html: title},
      ]}).status).toBe("checked")
    })
  })

  it("does not mistake an unrelated duplicate for the protected document heading", async () => {
    await withAIEditor("<custom-card><h1>Inner</h1></custom-card><h1>Title</h1><h1>Title</h1>", editor => {
      const state = editor.features.state.actions
      const target = aiElementTarget(editor, "body > h1")
      expect(state.checkAIOperations({type: "checkAIOperations", preserveTitle: true, diagnostics: true, operations: [{type: "remove", target}]}))
        .toMatchObject({status: "invalid", diagnostics: [{code: "protected_title"}]})
    })
  })

  it("accepts content after a protected heading and rejects a later destructive step", async () => {
    await withAIEditor("<h1>Existing</h1>", editor => {
      const state = editor.features.state.actions
      const options = {preserveTitle: true, diagnostics: true}
      const target = aiElementTarget(editor, "h1")
      const add: AIChangeOperation = {type: "insert_html", position: "after", target, html: "<p>New</p>"}
      expect(state.checkAIOperations({type: "checkAIOperations", ...options, operations: [add, {type: "remove", target}]}))
        .toMatchObject({status: "invalid", diagnostics: [{code: "protected_title", operationIndex: 1}]})
      expect(state.previewAIOperations({type: "previewAIOperations", editId: "keep", summary: "Add content", ...options, operations: [add]}))
        .toMatchObject({status: "previewing"})
      state.acceptAIEdit({type: "acceptAIEdit", editId: "keep"})
      expect(document.querySelector("h1 + p")?.textContent).toBe("New")
      expect(document.querySelector("h1")?.textContent).toBe("Existing")
      expect(state.checkAIOperations({type: "checkAIOperations", ...options, operations: [{type: "remove", target: aiElementTarget(editor, "h1")}]}))
        .toMatchObject({status: "invalid", diagnostics: [{code: "protected_title"}]})
    })
  })
})

describe("AI layout package creation", () => {
  it("uses the installed deck and page with positioned contents and keeps the edit undoable", async() => {
    await withAIEditor("<p></p>", async editor => {
      const pkg: WebWriterPackage = {
        name: "@webwriter/pages", version: "1.0.0", label: "Deck", authors: [], keywords: [], links: {}, scripts: [], styles: [],
        members: [{id: "deck", packageName: "@webwriter/pages", packageVersion: "1.0.0", exportName: "./widgets/webwriter-slides.js",
          kind: "widget", label: "Deck", insertable: true, tagName: "webwriter-slides",
          editingConfig: {content: "webwriter-page+", layout: {}}},
        {id: "slide", packageName: "@webwriter/pages", packageVersion: "1.0.0", exportName: "./widgets/webwriter-page.js",
          kind: "widget", label: "Slide", insertable: false, tagName: "webwriter-page", editingConfig: {content: "flow*"}}],
      }
      editor.features.dependency.setHeadlessPackages([pkg])
      const state = editor.features.state.actions
      const {target} = state.readAIDocument({type: "readAIDocument"})
      const operations: AIChangeOperation[] = [{type: "replace_document", target, layout: "slides",
        slides: ['<p style="left:40px;top:60px;width:180px">One</p>', '<p style="left:80px;top:200px;width:180px">Two</p>']}]
      expect(state.checkAIOperations({type: "checkAIOperations", operations})).toMatchObject({status: "checked"})
      expect(state.previewAIOperations({type: "previewAIOperations", editId: "deck", summary: "Deck", operations}))
        .toMatchObject({status: "previewing"})
      expect(document.querySelectorAll("webwriter-slides[role=document] > webwriter-page")).toHaveLength(2)
      expect(document.querySelector("webwriter-page > p")?.getAttribute("style")).toContain("left:40px")
      expect(document.body.classList.contains("ww-slides")).toBe(false)
      state.acceptAIEdit({type: "acceptAIEdit", editId: "deck"})
      expect(state.readAIDocument({type: "readAIDocument"})).toMatchObject({layout: "slides"})
      expect(state.readAIDocument({type: "readAIDocument", includeHead: true})).toMatchObject({
        review: {slides: [{authoredBodyLines: 1}, {authoredBodyLines: 1}]},
      })
      const slide = aiElementTarget(editor, "webwriter-page")
      const checkItem = (html: string) => state.checkAIOperations({type: "checkAIOperations", diagnostics: true, operations: [
        {type: "insert_html", target: slide, position: "append", html},
      ]})
      expect(checkItem("<p>Missing position</p>")).toMatchObject({status: "invalid", diagnostics: [{code: "invalid_layout"}]})
      expect(checkItem('<p style="left:120px;top:200px;width:180px">Another slide item</p>')).toMatchObject({status: "checked"})
      expect(state.undoAIEdit({type: "undoAIEdit", editId: "deck"})).toMatchObject({status: "undone"})
      expect(document.querySelector("webwriter-slides")).toBeNull()
    })
  })
})

describe("checking AI operations before they are queued", () => {
  it("rejects invalid nested content with a deterministic correction before preview", async () => {
    await withAIEditor("<ul><li>Keep</li></ul>", editor => {
      const state = editor.features.state.actions
      const target = aiElementTarget(editor, "ul")
      const operations: AIChangeOperation[] = [
        {type: "insert_html", target, position: "append", html: "<li>Valid</li>"},
        {type: "insert_html", target, position: "append", html: "<li><ol><p>Misplaced</p></ol></li>"},
      ]
      const check = () => state.checkAIOperations({type: "checkAIOperations", operations, diagnostics: true})
      expect(check()).toMatchObject({status: "invalid", diagnostics: [{code: "invalid_children", operationIndex: 1, element: "ol", suggestion: expect.stringContaining("<li>")}]})
      expect(check()).toEqual(check())
      expect(() => state.previewAIOperations({type: "previewAIOperations", editId: "invalid-list", summary: "Edit list", operations})).toThrow("Invalid children in <ol>")
      expect(editor.toHTML(true)).toBe("<ul><li>Keep</li></ul>")
      expect(editor.isEditingLocked).toBe(false)
    })
  })

  it("checks the combined result when two removals would leave an empty table head", async () => {
    await withAIEditor("<table><thead><tr><th>A</th></tr><tr><th>B</th></tr></thead></table>", editor => {
      const state = editor.features.state.actions
      const operations: AIChangeOperation[] = ["tr:first-child", "tr:last-child"].map(selector => ({type: "remove", target: aiElementTarget(editor, selector)}))
      for(const op of operations) expect(state.checkAIOperations({type: "checkAIOperations", operations: [op]}).status).toBe("checked")
      expect(state.checkAIOperations({type: "checkAIOperations", operations, diagnostics: true})).toMatchObject({status: "invalid", diagnostics: [{operationIndex: 1, element: "thead"}]})
    })
  })

  it("allows a required child to be replaced across two operations", async () => {
    await withAIEditor("<table><thead><tr><th>Old</th></tr></thead></table>", editor => {
      const state = editor.features.state.actions
      const operations: AIChangeOperation[] = [
        {type: "remove", target: aiElementTarget(editor, "tr")},
        {type: "insert_html", target: aiElementTarget(editor, "thead"), position: "append", html: "<tr><th>New</th></tr>"},
      ]
      expect(state.checkAIOperations({type: "checkAIOperations", operations}).status).toBe("checked")
      state.previewAIOperations({type: "previewAIOperations", editId: "replace-row", summary: "Replace a row", operations})
      state.acceptAIEdit({type: "acceptAIEdit", editId: "replace-row"})
      expect(document.querySelector("thead")?.innerHTML).toBe("<tr><th>New</th></tr>")
    })
  })

  it("keeps an imported list child while enforcing the rule for new siblings", async () => {
    await withAIEditor("<ul><p>Imported</p><li>Existing</li></ul>", editor => {
      const target = aiElementTarget(editor, "ul"), state = editor.features.state.actions
      const check = (html: string) => state.checkAIOperations({type: "checkAIOperations", diagnostics: true, operations: [
        {type: "insert_html", position: "append", target, html},
      ]})
      expect(check("<li>Allowed</li>").status).toBe("checked")
      expect(check("<p>Invalid</p>")).toMatchObject({status: "invalid", diagnostics: [{element: "ul", operationIndex: 0}]})
      expect(document.querySelector("ul > p")?.textContent).toBe("Imported")
    })
  })

  it("rejects replacement navigation supplied inside a new slide", async () => {
    await withAIEditor("<p>Existing</p>", editor => {
      const state = editor.features.state.actions, target = state.readAIDocument({type: "readAIDocument"}).target
      const check = state.checkAIOperations({type: "checkAIOperations", diagnostics: true, operations: [
        {type: "replace_document", target, layout: "slides", slides: ['<nav class="ww-slide-directions"><a href="#missing">Next</a></nav>']},
      ]})
      expect(check).toMatchObject({status: "invalid", diagnostics: [{code: "invalid_layout", element: "nav", operationIndex: 0}]})
    })
  })

  it("checks a concurrent merge before making a reviewed change permanent", async () => {
    await withAIEditor("<ul><li>Keep</li></ul>", editor => {
      const state = editor.features.state.actions, target = aiElementTarget(editor, "ul")
      state.previewAIOperations({type: "previewAIOperations", editId: "merged-list", summary: "Add an item", operations: [
        {type: "insert_html", target, position: "append", html: "<li>AI item</li>"},
      ]})
      const list = editor.doc.body.get(0) as Y.XmlElement
      editor.doc.doc.transact(() => list.insert(0, [new Y.XmlElement("p")]), "remote")
      expect(() => state.acceptAIEdit({type: "acceptAIEdit", editId: "merged-list"})).toThrow("Invalid children in <ul>")
      expect(editor.doc.body.toString()).not.toContain("AI item")
      expect(editor.doc.body.toString()).toContain("<p>")
      expect(editor.isEditingLocked).toBe(false)
    })
  })

  it("reports source errors that an HTML parser would silently recover", async () => {
    await withAIEditor("<p>Keep</p>", editor => {
      const state = editor.features.state.actions, target = aiElementTarget(editor, "p")
      const result = state.checkAIOperations({type: "checkAIOperations", diagnostics: true, operations: [
        {type: "replace_html", target, html: '<p title="first" title="second">Ambiguous</p>'},
      ]})
      expect(result).toMatchObject({status: "invalid", diagnostics: [{code: "html_parse_error", operationIndex: 0, message: expect.stringContaining("duplicate-attribute at line 1")}]})
    })
  })

  it("validates like a preview, reports what the change removes and leaves the document untouched", async () => {
    await withAIEditor('<div class="ww-slides-viewport"><section class="ww-slide"><h2>Tides</h2><p>The Moon pulls.</p></section><section class="ww-slide"><p>Another slide</p></section></div>', editor => {
      const state = editor.features.state.actions
      const slide = aiElementTarget(editor, "section")
      const before = editor.toHTML(true)
      expect(state.checkAIOperations({type: "checkAIOperations", operations: [{type: "replace_html", target: slide, html: '<section class="ww-slide"><h2 style="left:64px;top:64px;width:1152px">Eclipses</h2></section>'}]}))
        .toMatchObject({status: "checked", findings: expect.arrayContaining(["Removes the heading “Tides”."])})
      expect(state.checkAIOperations({type: "checkAIOperations", operations: [{type: "insert_html", target: slide, position: "after", html: '<section class="ww-slide"><h2 style="left:64px;top:64px;width:1152px">Eclipses</h2></section>'}]}))
        .toEqual({status: "checked", findings: []})
      expect(() => state.checkAIOperations({type: "checkAIOperations", operations: [
        {type: "remove", target: slide}, {type: "set_text", target: aiElementTarget(editor, "section p"), text: "Gone"},
      ]})).toThrow("Operations overlap")
      expect(editor.toHTML(true)).toBe(before)
      expect(editor.isEditingLocked).toBe(false)
      // The checked target IDs still work for the preview that follows.
      expect(state.previewAIOperations({type: "previewAIOperations", editId: "after-check", summary: "Add a slide", operations: [{type: "insert_html", target: slide, position: "after", html: '<section class="ww-slide"><h2 style="left:64px;top:64px;width:1152px">Eclipses</h2></section>'}]}))
        .toMatchObject({status: "previewing"})
      expect(document.querySelectorAll(".ww-slides-viewport > section.ww-slide")).toHaveLength(3)
      state.rejectAIEdit({type: "rejectAIEdit", editId: "after-check"})
    }, "ww-slides")
  })

  it("rejects edits that would break a layout before opening a preview", async () => {
    await withAIEditor('<div class="ww-slides-viewport"><section class="ww-slide"><p>Keep</p></section></div>', editor => {
      const state = editor.features.state.actions
      const before = editor.toHTML(true)
      const body = state.readAIDocument({type: "readAIDocument"}).target
      const slide = aiElementTarget(editor, ".ww-slide"), paragraph = aiElementTarget(editor, "p")
      const operations: AIChangeOperation[] = [
        {type: "insert_html", target: body, position: "append", html: "<p>Loose text</p>"},
        {type: "move", target: paragraph, destination: body, position: "append"},
        {type: "remove", target: slide},
        {type: "set_attributes", target: slide, attributes: {class: "plain"}},
      ]
      for(const operation of operations) expect(() => state.checkAIOperations({type: "checkAIOperations", operations: [operation]})).toThrow(/layout/i)
      expect(editor.toHTML(true)).toBe(before)
      expect(editor.isEditingLocked).toBe(false)
    }, "ww-slides")
  })

  it("changes body and outline-child styles and attributes from any read, but keeps content edits to complete reads", async () => {
    await withAIEditor("<h2>Heart</h2><p>The heart has four chambers.</p>", editor => {
      const state = editor.features.state.actions
      const outline = state.readAIDocument({type: "readAIDocument", mode: "outline"}) as {target: string, nodes: {target: string}[]}
      const targets = [
        outline.target,
        state.readAIDocument({type: "readAIDocument", mode: "boundary"}).target,
        state.readAIDocument({type: "readAIDocument", mode: "head"}).target,
        state.readAIDocument({type: "readAIDocument"}).target,
      ]
      // Content edited since the read does not stop a style change on the element itself.
      document.querySelector("p")!.append(" Valves keep blood flowing one way.")
      for(const target of targets) {
        expect(state.checkAIOperations({type: "checkAIOperations", operations: [{type: "set_styles", target, styles: {"background-color": "ivory"}}]}))
          .toEqual({status: "checked", findings: []})
      }
      expect(state.checkAIOperations({type: "checkAIOperations", operations: [{type: "set_styles", target: outline.nodes[0].target, styles: {color: "navy"}}]}))
        .toEqual({status: "checked", findings: []})
      expect(state.checkAIOperations({type: "checkAIOperations", operations: [{type: "set_attributes", target: targets[1], attributes: {title: "Heart"}}]}))
        .toEqual({status: "checked", findings: []})
      expect(() => state.checkAIOperations({type: "checkAIOperations", operations: [{type: "replace_html", target: outline.target, html: "<p>Gone</p>"}]})).toThrow("target changed")
      const before = editor.toHTML(true)
      expect(state.previewAIOperations({type: "previewAIOperations", editId: "theme", summary: "Suggest a design", operations: [
        {type: "set_styles", target: targets[0], styles: {"background-color": "ivory"}},
        {type: "set_styles", target: outline.nodes[0].target, styles: {color: "navy"}},
      ]})).toMatchObject({status: "previewing"})
      expect(document.body.style.backgroundColor).toBe("ivory")
      expect(document.querySelector("h2")!.style.color).toBe("navy")
      state.rejectAIEdit({type: "rejectAIEdit", editId: "theme"})
      expect(editor.toHTML(true)).toBe(before)
    })
  })

  it("reports changes outside the selected text that the turn read", async () => {
    await withAIEditor("<h2>Heart</h2><p>The heart has four chambers. Special cells start each beat.</p>", editor => {
      const state = editor.features.state.actions
      const text = document.querySelector("p")!.firstChild as Text
      const start = text.data.indexOf("Special")
      document.getSelection()!.setBaseAndExtent(text, start, text, text.data.length)
      const {selectionId} = state.readAISelection({type: "readAISelection"}) as {selectionId: string}
      const paragraph = aiElementTarget(editor, "p"), heading = aiElementTarget(editor, "h2")
      const operations: AIChangeOperation[] = [
        {type: "replace_html", target: paragraph, html: "<p>The heart is a pump. Some cells give each beat its signal.</p>"},
        {type: "set_text", target: heading, text: "The heart"},
      ]
      expect(state.checkAIOperations({type: "checkAIOperations", operations, selectionIds: [selectionId]}).findings).toEqual([
        "Renames the heading “Heart” to “The heart”.",
        expect.stringContaining("Changes the text around the selected text in <p>"),
        "Changes <h2> “Heart”, which lies outside the selected text.",
      ])
      // Without a selection read in this turn, the request is not about one.
      expect(state.checkAIOperations({type: "checkAIOperations", operations}).findings).toEqual(["Renames the heading “Heart” to “The heart”."])
    })
  })
})

describe("document state operation boundaries", () => {
  it("flattens direct DOM changes and sections from collaboration before saving", async () => {
    await withAIEditor("<p>Before</p>", editor => {
      const wrapper = document.createElement("aside")
      const local = document.createElement("p")
      local.textContent = "Local"
      wrapper.append(local)
      document.body.append(wrapper)
      editor.doc.syncFromDOM()
      expect(local.parentElement).toBe(document.body)

      const remote = new Y.XmlElement("main")
      const paragraph = new Y.XmlElement("p")
      paragraph.insert(0, [new Y.XmlText("Remote")])
      remote.insert(0, [paragraph])
      editor.doc.doc.transact(() => editor.doc.body.insert(editor.doc.body.length, [remote]), "remote-client")

      expect(editor.toHTML(true)).toBe("<p>Before</p><p>Local</p><p>Remote</p>")
      expect(editor.doc.body.toString()).not.toMatch(/<aside|<main/)
    })
  })

  it.each(["document", "selection", "operations"])("preserves another owner's editing lock when a %s preview is rejected", async scope => {
    await withAIEditor("<p>Before</p><blockquote>Keep</blockquote>", editor => {
      const state = editor.features.state.actions
      const text = document.querySelector("p")!.firstChild!
      document.getSelection()!.setBaseAndExtent(text, 0, text, 6)
      const target = aiElementTarget(editor, "p")
      const owner = {}
      editor.lockEditing(owner)
      const preview = () => scope === "document"
        ? state.previewAIDocument({type: "previewAIDocument", editId: "locked", summary: "Revise", html: "<p>After</p>"})
        : scope === "selection"
          ? state.previewAISelection({type: "previewAISelection", editId: "locked", summary: "Revise", html: "After"})
          : state.previewAIOperations({type: "previewAIOperations", editId: "locked", summary: "Revise", operations: [{type: "set_text", target, text: "After"}]})
      expect(preview).toThrow("currently locked")
      expect(editor.hasEditingLock(owner)).toBe(true)
      expect(editor.toHTML(true)).toBe("<p>Before</p><blockquote>Keep</blockquote>")
      expect(editor.appendix.querySelector(".◆ai-review-toolbar")).toBeNull()
      editor.unlockEditing(owner)
      expect(preview()).toMatchObject({status: "previewing"})
      state.rejectAIEdit({type: "rejectAIEdit", editId: "locked"})
      expect(editor.isEditingLocked).toBe(false)
      expect(editor.toHTML(true)).toBe("<p>Before</p><blockquote>Keep</blockquote>")
    })
  })

  it("reads a captured SVG selection without serializing capture markers", async () => {
    await withAIEditor('<svg xmlns="http://www.w3.org/2000/svg"><circle r="5"></circle></svg><p>Keep</p>', editor => {
      const graphic = document.querySelector("svg")!
      editor.features.selection.captureElement(graphic)
      const result = editor.features.state.actions.readAISelection({type: "readAISelection"})
      expect(result.kind).toBe("capture")
      expect(result.html).toContain('<circle r="5"')
      expect(result.html).not.toContain("◆")
      expect(result).toMatchObject({context: {tagName: "body"}})
      expect(editor.toHTML(true)).not.toContain("◆")
    })
  })

  it("distinguishes an exact native element selection from a text range", async () => {
    await withAIEditor("<p>Hello</p><blockquote>Keep</blockquote>", editor => {
      const paragraph = document.querySelector("p")!
      editor.features.selection.selectElement(paragraph)
      expect(editor.features.state.actions.readAISelection({type: "readAISelection"})).toMatchObject({kind: "element", html: "<p>Hello</p>", collapsed: false})
      document.getSelection()!.setBaseAndExtent(paragraph.firstChild!, 1, paragraph.firstChild!, 4)
      editor.features.selection.processSelection(false, {scrollIntoView: false})
      expect(editor.features.state.actions.readAISelection({type: "readAISelection"})).toMatchObject({kind: "range", html: "ell", text: "ell", collapsed: false})
    })
  })

  it("paginates inspection while preserving authored attributes and excluding editor markers", async () => {
    await withAIEditor('<p class="authored">First</p><p title="Second">Second</p><p>Third</p>', editor => {
      const state = editor.features.state.actions
      const first = document.querySelector("p")!
      editor.features.selection.selectElement(first)
      const page = state.inspectAIElements({type: "inspectAIElements", selector: "p", limit: 1})
      expect(page.total).toBe(3)
      expect(page.nextOffset).toBe(1)
      expect(page.elements[0].attributes.class).toBe("authored")
      const tail = state.inspectAIElements({type: "inspectAIElements", selector: "p", offset: 1, limit: 2})
      expect(tail.total).toBe(3)
      expect(tail.nextOffset).toBeUndefined()
      expect(tail.elements.map(element => element.text)).toEqual(["Second", "Third"])
      expect(tail.elements[0].attributes.title).toBe("Second")
      expect(editor.toHTML(true)).not.toContain("◆")
    })
  })

  it("finds phrased text in an authored block without paging through the body", async () => {
    const filler = "<p>Other content.</p>".repeat(100)
    await withAIEditor(filler + '<p id="marker">Appendix <em>MARKER</em>: Final.</p>', editor => {
      const state = editor.features.state.actions
      expect(state.inspectAIElements({type: "inspectAIElements", text: " appendix   marker "})).toMatchObject({
        total: 1, elements: [{attributes: {id: "marker"}, html: '<p id="marker">Appendix <em>MARKER</em>: Final.</p>', truncated: false}],
      })
      expect(state.inspectAIElements({type: "inspectAIElements", selector: "h2", text: "marker"})).toMatchObject({total: 0})
    })
  })

  it("writes plain font and text color declarations on BODY as theme options and refuses ones BODY would drop", async () => {
    await withAIEditor("<p>Hello</p>", editor => {
      const state = editor.features.state.actions
      const target = state.readAIDocument({type: "readAIDocument"}).target
      expect(() => state.checkAIOperations({type: "checkAIOperations", operations: [{type: "set_styles", target, styles: {"background-color": "#f5f8f4", "accent-color": "#4c806b"}}]}))
        .toThrow(/BODY styles take only background-color and the document theme .*not "accent-color"/)
      state.previewAIOperations({type: "previewAIOperations", editId: "theme", summary: "Theme", operations: [
        {type: "set_styles", target, styles: {"font-family": "system-ui", color: "#263b35", "--ww-text-color": "#111111", "background-color": "#f5f8f4"}},
      ]})
      try {
        const style = document.body.style
        expect([style.getPropertyValue("--ww-font-family"), style.getPropertyValue("--ww-text-color"), style.backgroundColor, style.fontFamily, style.color])
          .toEqual(["system-ui", "#111111", "#f5f8f4", "", ""])
      }
      finally { state.rejectAIEdit({type: "rejectAIEdit", editId: "theme"}) }
    })
  })

  it("reports the document theme, including accents kept on the root element, with the head", async () => {
    await withAIEditor("<p>Hello</p>", editor => {
      const state = editor.features.state.actions
      expect(state.readAIDocument({type: "readAIDocument", mode: "head"})).not.toHaveProperty("theme")
      const target = state.readAIDocument({type: "readAIDocument"}).target
      state.previewAIOperations({type: "previewAIOperations", editId: "theme", summary: "Theme", operations: [
        {type: "set_styles", target, styles: {"--ww-text-color": "#2b3137", "--ww-theme-accent-1": "#2e7d6b"}},
      ]})
      try {
        // The accent goes to the root element, outside the BODY html a model reads.
        expect(document.documentElement.style.getPropertyValue("--ww-theme-accent-1")).toBe("#2e7d6b")
        const theme = {"--ww-text-color": "#2b3137", "--ww-theme-accent-1": "#2e7d6b"}
        expect(state.readAIDocument({type: "readAIDocument", mode: "head"})).toMatchObject({theme})
        expect(state.readAIDocument({type: "readAIDocument", includeHead: true})).toMatchObject({theme})
        expect(state.readAIDocument({type: "readAIDocument"})).not.toHaveProperty("theme")
      }
      finally { state.rejectAIEdit({type: "rejectAIEdit", editId: "theme"}) }
      expect(document.documentElement.style.getPropertyValue("--ww-theme-accent-1")).toBe("")
    })
  })

  it("inspects the body itself when a selector names it", async () => {
    await withAIEditor("<p>Hello</p>", editor => {
      const state = editor.features.state.actions
      document.body.style.color = "navy"
      expect(state.inspectAIElements({type: "inspectAIElements", selector: "body", properties: ["color"]})).toMatchObject({
        total: 1, elements: [{tagName: "body", attributes: {style: expect.stringContaining("navy")}}],
      })
      expect(state.inspectAIElements({type: "inspectAIElements", selector: "body, p"}).elements.map(element => element.tagName)).toEqual(["body", "p"])
    })
  })

  it.each([
    {target: "body", html: "<p>Body</p>", highlighted: false},
    {target: "body > [role=document]", html: '<div role="document"><p>Document</p></div>', highlighted: false},
    {target: "blockquote > [role=document]", html: '<blockquote><p role="document">Nested document</p></blockquote>', highlighted: true},
  ])("highlights only specific content when the AI edit targets $target", async ({target, html, highlighted}) => {
    await withAIEditor(html, editor => {
      const state = editor.features.state.actions
      const element = document.querySelector<HTMLElement>(target)!
      const editId = "review-highlight"
      const scroll = vi.spyOn(element, "scrollIntoView").mockImplementation(() => {})
      state.previewAIOperations({type: "previewAIOperations", editId, summary: "Change the background", operations: [
        {type: "set_styles", target: aiElementTarget(editor, target), styles: {"background-color": "#eef6ff"}},
      ]})
      expect(hasPresentationState(element, "ai-preview-change")).toBe(highlighted)
      expect(state.gotoAIEdit({type: "gotoAIEdit", editId})).toEqual({status: "located"})
      expect(scroll).toHaveBeenCalled()
      expect(hasPresentationState(element, "ai-preview-pulse")).toBe(highlighted)

      expect(state.acceptAIEdit({type: "acceptAIEdit", editId}).status).toBe("applied")
      expect(hasPresentationState(element, "ai-preview-change")).toBe(false)
      expect(state.gotoAIEdit({type: "gotoAIEdit", editId})).toEqual({status: "located"})
      expect(hasPresentationState(element, "ai-preview-pulse")).toBe(highlighted)
      expect(state.undoAIEdit({type: "undoAIEdit", editId}).status).toBe("undone")
    })
  })

  it.each(["smooth", "instant"] as const)("locates and accepts a reviewed element with %s scrolling", async behavior => {
    vi.useFakeTimers({toFake: ["setTimeout", "clearTimeout"]})
    try {
      await withAIEditor(behavior === "instant" ? '<p style="--ww-ui-transition:none">Before</p><blockquote>Keep</blockquote>' : "<p>Before</p><blockquote>Keep</blockquote>", editor => {
        const state = editor.features.state.actions
        const paragraph = document.querySelector("p")!
        const blockquote = document.querySelector("blockquote")!
        const scroll = vi.spyOn(paragraph, "scrollIntoView").mockImplementation(() => {})
        state.previewAIOperations({type: "previewAIOperations", editId: "review-location", summary: "Revise text", operations: [
          {type: "set_text", target: aiElementTarget(editor, "p"), text: "After"},
        ]})
        const marker = "ai-edit-1"
        expect(hasPresentationState(paragraph, marker)).toBe(true)
        const pulse = {animationName: "◆ai-preview-pulse", currentTime: 80, play: vi.fn()}
        Object.defineProperty(paragraph, "getAnimations", {configurable: true, value: () => [pulse]})
        vi.spyOn(paragraph, "offsetWidth", "get").mockImplementation(() => { throw new Error("layout read") })
        scroll.mockClear()
        expect(state.gotoAIEdit({type: "gotoAIEdit", editId: "review-location"})).toEqual({status: "located"})
        expect(scroll).toHaveBeenCalledExactlyOnceWith({block: "center", behavior})
        expect(hasPresentationState(paragraph, "ai-preview-pulse")).toBe(true)
        expect(pulse.currentTime).toBe(0)
        expect(pulse.play).toHaveBeenCalledOnce()
        vi.advanceTimersByTime(600)
        pulse.currentTime = 80
        expect(state.gotoAIEdit({type: "gotoAIEdit", editId: "review-location"})).toEqual({status: "located"})
        expect(pulse.currentTime).toBe(0)
        expect(pulse.play).toHaveBeenCalledTimes(2)
        vi.advanceTimersByTime(600)
        expect(hasPresentationState(paragraph, "ai-preview-pulse")).toBe(true)
        vi.advanceTimersByTime(600)
        expect(hasPresentationState(paragraph, "ai-preview-pulse")).toBe(false)
        expect(state.acceptAIEdit({type: "acceptAIEdit", editId: "review-location"})).toMatchObject({status: "applied"})
        expect(document.querySelector("p")).toBe(paragraph)
        expect(document.querySelector("blockquote")).toBe(blockquote)
        expect(hasPresentationState(paragraph, marker)).toBe(true)
        expect(hasPresentationState(paragraph, "ai-preview-change")).toBe(false)
        expect(editor.toHTML(true)).not.toContain("◆")
        expect(editor.isEditingLocked).toBe(false)
      })
    }
    finally { vi.useRealTimers() }
  })

  it("rolls back when a widget removes its own style target during an earlier attribute operation", async () => {
    customElements.define("state-removing-widget", class extends HTMLElement {
      static observedAttributes = ["title"]
      attributeChangedCallback(_name: string, _old: string | null, value: string | null) {
        if(this.isConnected && value === "Remove") this.remove()
      }
    })
    await withAIEditor('<state-removing-widget title="Before"></state-removing-widget><blockquote>Keep</blockquote>', editor => {
      const state = editor.features.state.actions
      const target = aiElementTarget(editor, "state-removing-widget")
      expect(() => state.previewAIOperations({type: "previewAIOperations", editId: "widget-concurrent", summary: "Configure", availableWidgets: ["state-removing-widget"], operations: [
        {type: "set_attributes", target, attributes: {title: "Remove"}},
        {type: "set_styles", target, styles: {color: "red"}},
      ]})).toThrow("style target is unavailable")
      expect(editor.toHTML(true)).toBe('<state-removing-widget title="Before"></state-removing-widget><blockquote>Keep</blockquote>')
      expect(editor.isEditingLocked).toBe(false)
      expect(editor.appendix.querySelector(".◆ai-review-toolbar")).toBeNull()
      expect((presentationStateElements(document, "ai-preview-change")[0] ?? null)).toBeNull()
    })
  })

  it.each([
    {path: [0], expected: "<p>First</p>"},
    {path: [0, 0], expected: "<p>First</p>"},
    {path: [], expected: "<p>First</p><!--keep--><blockquote>Other</blockquote>"},
    {path: [99], expected: "<p>First</p><!--keep--><blockquote>Other</blockquote>"},
    {path: [0, 0, 0], expected: "<p>First</p><!--keep--><blockquote>Other</blockquote>"},
  ])("opens HTML from fallback path $path when native selection is absent", async ({path, expected}) => {
    await withAIEditor("<p>First</p><!--keep--><blockquote>Other</blockquote>", editor => {
      editor.features.selection.disable()
      document.getSelection()!.removeAllRanges()
      const nodes = Array.from(document.body.childNodes)
      const state = editor.features.state.actions
      expect(state.beginHTMLSelectionEdit({type: "beginHTMLSelectionEdit", path})).toEqual({html: expected})
      state.setHTMLSelectionEditPending({type: "setHTMLSelectionEditPending", pending: true})
      expect(editor.isEditingLocked).toBe(true)
      expect(editor.toHTML(true)).toBe("<p>First</p><!--keep--><blockquote>Other</blockquote>")
      state.discardHTMLSelectionEdit({type: "discardHTMLSelectionEdit"})
      expect(Array.from(document.body.childNodes)).toEqual(nodes)
      expect(editor.isEditingLocked).toBe(false)
      expect((presentationStateElements(document, "html-source-pending", "style-target-hovered")[0] ?? null)).toBeNull()
    })
  })

  it("keeps a pending HTML selection and its lock when a second edit is refused", async () => {
    await withAIEditor("<p>Keep</p><blockquote>Other</blockquote>", editor => {
      const state = editor.features.state.actions
      const paragraph = document.querySelector("p")!
      document.getSelection()!.setPosition(paragraph.firstChild!, 2)
      state.beginHTMLSelectionEdit({type: "beginHTMLSelectionEdit"})
      state.setHTMLSelectionEditPending({type: "setHTMLSelectionEditPending", pending: true})

      expect(() => state.beginHTMLSelectionEdit({type: "beginHTMLSelectionEdit", path: [1]})).toThrow("pending HTML change")
      expect(editor.features.state.isHTMLSelectionEditPending).toBe(true)
      expect(editor.isEditingLocked).toBe(true)
      expect(hasPresentationState(paragraph, "html-source-pending")).toBe(true)
      expect(editor.toHTML(true)).toBe("<p>Keep</p><blockquote>Other</blockquote>")

      state.discardHTMLSelectionEdit({type: "discardHTMLSelectionEdit"})
      expect(editor.isEditingLocked).toBe(false)
      expect(hasPresentationState(paragraph, "html-source-pending")).toBe(false)
    })
  })

  it("marks the body for a comment-only pending range and restores the exact range on discard", async () => {
    await withAIEditor("<p>Keep</p><!--note--><blockquote>Other</blockquote>", editor => {
      editor.features.selection.disable()
      const selection = document.getSelection()!
      const comment = document.body.childNodes[1]
      const range = document.createRange()
      range.selectNode(comment)
      selection.removeAllRanges()
      selection.addRange(range)
      const state = editor.features.state.actions
      expect(state.beginHTMLSelectionEdit({type: "beginHTMLSelectionEdit"})).toEqual({html: "<!--note-->"})
      state.setHTMLSelectionEditPending({type: "setHTMLSelectionEditPending", pending: true})
      expect(hasPresentationState(document.body, "html-source-pending")).toBe(true)
      expect(editor.toHTML(true)).toBe("<p>Keep</p><!--note--><blockquote>Other</blockquote>")
      selection.setPosition(document.querySelector("blockquote")!.firstChild!, 2)
      state.discardHTMLSelectionEdit({type: "discardHTMLSelectionEdit"})
      expect(selection.getRangeAt(0).startContainer).toBe(document.body)
      expect(selection.getRangeAt(0).startOffset).toBe(1)
      expect(selection.getRangeAt(0).endOffset).toBe(2)
      expect(document.body.childNodes[1]).toBe(comment)
      expect(hasPresentationState(document.body, "html-source-pending")).toBe(false)
    })
  })

  it("marks each intersected body child for a pending range across independent flows", async () => {
    await withAIEditor("<figure id=\"figure\"><p>First</p></figure><!--keep--><blockquote>Other</blockquote><p>Outside</p>", editor => {
      editor.features.selection.disable()
      const figure = document.querySelector("figure")!
      const blockquote = document.querySelector("blockquote")!
      const outside = document.body.lastElementChild!
      document.getSelection()!.setBaseAndExtent(figure.querySelector("p")!.firstChild!, 2, blockquote.firstChild!, 3)
      const state = editor.features.state.actions
      state.beginHTMLSelectionEdit({type: "beginHTMLSelectionEdit"})
      state.setHTMLSelectionEditPending({type: "setHTMLSelectionEditPending", pending: true})
      expect(hasPresentationState(figure, "html-source-pending")).toBe(true)
      expect(hasPresentationState(blockquote, "html-source-pending")).toBe(true)
      expect(hasPresentationState(outside, "html-source-pending")).toBe(false)
      state.discardHTMLSelectionEdit({type: "discardHTMLSelectionEdit"})
      expect((presentationStateElements(document, "html-source-pending")[0] ?? null)).toBeNull()
      expect(editor.toHTML(true)).toBe("<figure id=\"figure\"><p>First</p></figure><!--keep--><blockquote>Other</blockquote><p>Outside</p>")
    })
  })

  it("releases review presentation after a pending HTML application fails during synchronization", async () => {
    await withAIEditor("<p>Before</p><blockquote>Keep</blockquote>", editor => {
      const state = editor.features.state.actions
      document.getSelection()!.setPosition(document.querySelector("p")!.firstChild!, 2)
      state.beginHTMLSelectionEdit({type: "beginHTMLSelectionEdit"})
      state.setHTMLSelectionEditPending({type: "setHTMLSelectionEditPending", pending: true})
      const syncFromDOM = editor.doc.syncFromDOM.bind(editor.doc)
      let failed = false
      const sync = vi.spyOn(editor.doc, "syncFromDOM").mockImplementation((...args) => {
        // Happy DOM dispatches selection changes synchronously while replacing
        // the range. Fail the command's explicit sync after those notifications.
        if(!failed && args.length === 0) {
          failed = true
          throw new Error("Sync failed")
        }
        return syncFromDOM(...args)
      })
      expect(() => state.applyHTMLSelectionEdit({type: "applyHTMLSelectionEdit", html: "<p>After</p>"})).toThrow("Sync failed")
      expect(editor.features.state.isHTMLSelectionEditPending).toBe(true)
      expect(editor.isEditingLocked).toBe(true)
      sync.mockRestore()
      state.discardHTMLSelectionEdit({type: "discardHTMLSelectionEdit"})
      expect(editor.isEditingLocked).toBe(false)
      expect((presentationStateElements(document, "html-source-pending", "style-target-hovered")[0] ?? null)).toBeNull()
      expect(hasPresentationState(document.documentElement, "html-source-review-active")).toBe(false)
      editor.doc.syncFromDOM()
      expect(editor.doc.body.toString()).toContain("After")
      expect(document.querySelector("blockquote")!.textContent).toBe("Keep")
    })
  })

  it("validates template content inside a documented widget's public contract", async () => {
    customElements.define("state-template-widget", class extends HTMLElement {})
    await withAIEditor("<p>Keep</p>", editor => {
      const state = editor.features.state.actions
      state.previewAIOperations({type: "previewAIOperations", editId: "template-widget", summary: "Add exercise", availableWidgets: ["state-template-widget"], operations: [
        {type: "insert_html", target: aiElementTarget(editor, "p"), position: "after", html: '<state-template-widget><template><label>Answer<input type="text"></label></template></state-template-widget>'},
      ]})
      const template = document.querySelector("template")!
      expect(template.content.querySelector("label")?.textContent).toBe("Answer")
      expect(template.content.querySelector("input")?.type).toBe("text")
      state.rejectAIEdit({type: "rejectAIEdit", editId: "template-widget"})
      expect(editor.toHTML(true)).toBe("<p>Keep</p>")
    })
  })

  it("renames repeated authored IDs when it applies a proposal and leaves widget parts to the check", async () => {
    customElements.define("state-id-quiz", class extends HTMLElement {})
    customElements.define("state-id-item", class extends HTMLElement {})
    await withAIEditor('<h2 id="intro">Intro</h2><p>Keep</p>', editor => {
      const state = editor.features.state.actions
      const availableWidgets = ["state-id-quiz", "state-id-item"]
      const operations: AIChangeOperation[] = [{type: "insert_html", target: aiElementTarget(editor, "p"), position: "after", html: '<h2 id="intro">Again</h2><h3 id="step">One</h3><h3 id="step">Two</h3>'
        + '<state-id-quiz><state-id-item id="a"></state-id-item><state-id-item id="a"></state-id-item></state-id-quiz><state-id-quiz><state-id-item id="a"></state-id-item></state-id-quiz>'}]
      expect(state.checkAIOperations({type: "checkAIOperations", operations, availableWidgets}))
        .toEqual({status: "checked", findings: [expect.stringContaining("Gives 2 parts of a <state-id-quiz> the ID “a”.")]})
      state.previewAIOperations({type: "previewAIOperations", editId: "ids", summary: "Add steps", availableWidgets, operations})
      state.acceptAIEdit({type: "acceptAIEdit", editId: "ids"})
      expect(Array.from(document.querySelectorAll("h2, h3"), heading => heading.id)).toEqual(["intro", expect.stringMatching(/^ww-/), "step", "step-2"])
      expect(Array.from(document.querySelectorAll("state-id-item"), item => item.id)).toEqual(["a", "a", "a"])
    })
  })

  it.each(["empty", "outside"])("refuses replacing an %s document selection", async kind => {
    await withAIEditor("<p>Keep</p>", editor => {
      editor.features.selection.disable()
      const selection = document.getSelection()!
      if(kind === "empty") selection.removeAllRanges()
      else selection.setPosition(document.head, 0)
      expect(() => editor.features.state.actions.replaceAISelection({type: "replaceAISelection", html: "New"})).toThrow("no document selection")
      expect(editor.toHTML(true)).toBe("<p>Keep</p>")
    })
  })

  it("reads text and comment targets without exposing them as element targets", async () => {
    await withAIEditor("<p>Hello<!--note--> world</p>", editor => {
      const state = editor.features.state.actions
      const paragraph = aiElementTarget(editor, "p")
      const outline = state.readAIDocument({type: "readAIDocument", target: paragraph, mode: "outline"})
      if(!("nodes" in outline)) throw new Error("Expected an outline")
      expect(outline.nodes.map(node => node.nodeType)).toEqual([Node.TEXT_NODE, Node.COMMENT_NODE, Node.TEXT_NODE])
      const textTarget = state.readAIDocument({type: "readAIDocument", target: outline.nodes[0].target}).target
      expect(state.inspectAIElements({type: "inspectAIElements", targets: [textTarget, outline.nodes[1].target]}).elements).toEqual([])
      state.previewAIOperations({type: "previewAIOperations", editId: "text-node", summary: "Revise text", operations: [
        {type: "set_text", target: textTarget, text: "Goodbye"},
      ]})
      expect(editor.toHTML(true)).toBe("<p>Goodbye<!--note--> world</p>")
      state.rejectAIEdit({type: "rejectAIEdit", editId: "text-node"})
      expect(editor.toHTML(true)).toBe("<p>Hello<!--note--> world</p>")
    })
  })

  it.each(["set_attributes", "set_styles", "insert_html"] as const)("rejects %s on a text target before changing authored DOM", async type => {
    await withAIEditor("<p>Keep</p>", editor => {
      const state = editor.features.state.actions
      const outline = state.readAIDocument({type: "readAIDocument", target: aiElementTarget(editor, "p"), mode: "outline"})
      if(!("nodes" in outline)) throw new Error("Expected an outline")
      const target = state.readAIDocument({type: "readAIDocument", target: outline.nodes[0].target}).target
      const operation: AIChangeOperation = type === "set_attributes" ? {type, target, attributes: {title: "New"}}
        : type === "set_styles" ? {type, target, styles: {color: "red"}}
        : {type, target, position: "append", html: "<em>New</em>"}
      expect(() => state.previewAIOperations({type: "previewAIOperations", editId: type, summary: "Invalid", operations: [operation]})).toThrow()
      expect(editor.toHTML(true)).toBe("<p>Keep</p>")
      expect(editor.isEditingLocked).toBe(false)
    })
  })

  it("rejects a saved selection overlapping an earlier removal during preparation", async () => {
    await withAIEditor("<figure id=\"figure\"><p>Hello</p></figure><blockquote>Keep</blockquote>", editor => {
      const state = editor.features.state.actions
      const figure = document.querySelector("figure")!
      const text = figure.querySelector("p")!.firstChild!
      document.getSelection()!.setBaseAndExtent(text, 1, text, 4)
      const selectionId = state.readAISelection({type: "readAISelection"}).selectionId!
      expect(() => state.previewAIOperations({type: "previewAIOperations", editId: "removed-selection", summary: "Invalid", operations: [
        {type: "remove", target: aiElementTarget(editor, "figure")},
        {type: "replace_selection", selectionId, html: "New"},
      ]})).toThrow("overlap the saved selection")
      expect(document.querySelector("figure")).toBe(figure)
      expect(document.getSelection()!.toString()).toBe("ell")
      expect(editor.toHTML(true)).toBe("<figure id=\"figure\"><p>Hello</p></figure><blockquote>Keep</blockquote>")
      expect(editor.isEditingLocked).toBe(false)
    })
  })

  it.each(["removed", "replaced", "edited"])("rejects a saved selection whose content was %s by direct DOM editing", async mutation => {
    await withAIEditor("<p>Hello</p><blockquote>Keep</blockquote>", editor => {
      const state = editor.features.state.actions
      const paragraph = document.querySelector("p")!
      const text = paragraph.firstChild!
      document.getSelection()!.setBaseAndExtent(text, 1, text, 4)
      const selectionId = state.readAISelection({type: "readAISelection"}).selectionId!
      if(mutation === "removed") paragraph.remove()
      else if(mutation === "replaced") paragraph.replaceWith(paragraph.cloneNode(true))
      else text.textContent = "Changed"
      const before = editor.toHTML(true)
      expect(() => state.previewAIOperations({type: "previewAIOperations", editId: "stale-range", summary: "Invalid", operations: [
        {type: "replace_selection", selectionId, html: "New"},
      ]})).toThrow("saved selection changed")
      expect(editor.toHTML(true)).toBe(before)
      expect(editor.isEditingLocked).toBe(false)
    })
  })

  it("allows documented widget attributes and styles while keeping its light DOM intact", async () => {
    await withAIEditor('<state-config-widget title="Old"><p>Owned</p></state-config-widget><blockquote>Keep</blockquote>', editor => {
      const state = editor.features.state.actions
      const widget = document.querySelector("state-config-widget")!
      const child = widget.firstChild
      const target = aiElementTarget(editor, "state-config-widget")
      state.previewAIOperations({type: "previewAIOperations", editId: "configure", summary: "Configure widget", availableWidgets: ["state-config-widget"], operations: [
        {type: "set_attributes", target, attributes: {title: "New"}},
        {type: "set_styles", target, styles: {color: "red"}},
      ]})
      expect(widget.getAttribute("title")).toBe("New")
      expect((widget as HTMLElement).style.color).toBe("red")
      expect(widget.firstChild).toBe(child)
      expect(state.inspectAIElements({type: "inspectAIElements", selector: "state-config-widget p"}).elements).toEqual([])
      state.acceptAIEdit({type: "acceptAIEdit", editId: "configure"})
      expect(document.querySelector("state-config-widget")).toBe(widget)
      expect(widget.firstChild).toBe(child)
      expect(editor.toHTML(true)).not.toContain("◆")
    })
  })

  it("retains unfamiliar content in a whole-body proposal and validates newly inserted siblings", async () => {
    await withAIEditor('<unlisted-widget answer="7"></unlisted-widget><p>Before</p>', editor => {
      const state = editor.features.state.actions
      const target = state.readAIDocument({type: "readAIDocument"}).target
      state.previewAIOperations({type: "previewAIOperations", editId: "whole-body", summary: "Revise paragraph", operations: [
        {type: "replace_document", target, html: '<unlisted-widget answer="7"></unlisted-widget><p>After</p>'},
      ]})
      expect(editor.toHTML(true)).toBe('<unlisted-widget answer="7"></unlisted-widget><p>After</p>')
      state.rejectAIEdit({type: "rejectAIEdit", editId: "whole-body"})
      expect(editor.toHTML(true)).toBe('<unlisted-widget answer="7"></unlisted-widget><p>Before</p>')
    })
  })

  it("enforces the total operation-size limit before applying a valid first operation", async () => {
    await withAIEditor("<p>Keep</p>", editor => {
      const state = editor.features.state.actions
      const target = aiElementTarget(editor, "p")
      expect(() => state.previewAIOperations({type: "previewAIOperations", editId: "oversized", summary: "Invalid", operations: [
        {type: "set_text", target, text: "New"},
        {type: "insert_html", target, position: "after", html: "x".repeat(1_000_000)},
      ]})).toThrow("operation batch is too large")
      expect(editor.toHTML(true)).toBe("<p>Keep</p>")
      expect(editor.isEditingLocked).toBe(false)
    })
  })

  it("previews large original attachments and saves accepted media and download bytes", async () => {
    await withAIEditor("<p>Keep</p>", async editor => {
      const state = editor.features.state.actions
      const photo = new File([new Uint8Array(1_000_001)], "Diagram & notes.png", {type: "image/png"})
      const audio = new File(["recording"], "clip.mp3", {type: "audio/mpeg"})
      const handout = new File([new Uint8Array([0xff, 0x81, 0x0d, 0x0a])], "handout.html", {type: "text/html"})
      const attachmentFiles = [{id: "photo", file: photo}, {id: "audio", file: audio}, {id: "handout", file: handout}]
      const target = state.readAIDocument({type: "readAIDocument", mode: "boundary"}).target
      const operations: AIChangeOperation[] = [{type: "insert_html", target, position: "append",
        html: '<picture><img src="attachment:Diagram &amp; notes.png" alt="attachment: is literal here"></picture>'
          + '<audio controls src=attachment:audio></audio><p><a href=attachment:handout>Handout</a></p>'}]
      const createURL = vi.spyOn(URL, "createObjectURL")
      const revokeURL = vi.spyOn(URL, "revokeObjectURL")
      expect(state.checkAIOperations({type: "checkAIOperations", operations, attachmentFiles}).status).toBe("checked")
      expect(createURL).not.toHaveBeenCalled()
      const preview = (editId: string) => state.previewAIOperations({type: "previewAIOperations", editId, summary: "Insert original files.", operations, attachmentFiles})

      expect(preview("discarded").status).toBe("previewing")
      const rejectedSrc = document.querySelector("img")!.getAttribute("src")!
      expect(rejectedSrc).toMatch(/^blob:/)
      expect(state.rejectAIEdit({type: "rejectAIEdit", editId: "discarded"}).status).toBe("rejected")
      expect(revokeURL).toHaveBeenCalledWith(rejectedSrc)
      expect(editor.toHTML(true)).toBe("<p>Keep</p>")

      expect(preview("attached").status).toBe("previewing")
      expect(state.acceptAIEdit({type: "acceptAIEdit", editId: "attached"}).status).toBe("applied")
      const image = document.querySelector("img")!
      const download = document.querySelector("a")!
      expect(image.alt).toBe("attachment: is literal here")
      expect(download.download).toBe(handout.name)
      const snapshot = await state.snapshotState({type: "snapshotState"})
      expect(snapshot.assets).toHaveLength(3)
      expect(snapshot.assets?.find(asset => asset.url === image.getAttribute("src"))?.blob.size).toBe(photo.size)
      expect(snapshot.assets?.find(asset => asset.url === document.querySelector("audio")!.getAttribute("src"))?.blob.type).toBe(audio.type)
      const downloaded = snapshot.assets?.find(asset => asset.url === download.getAttribute("href"))?.blob
      expect(downloaded?.type).toBe("application/octet-stream")
      expect(await downloaded?.arrayBuffer()).toEqual(await handout.arrayBuffer())
      const saved = new DOMParser().parseFromString(await editor.serializeHTML(), "text/html")
      expect(saved.querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/png;base64,/)
      expect(saved.querySelector("a")?.getAttribute("href")).toBe("data:application/octet-stream;base64,/4ENCg==")
      expect(state.undoAIEdit({type: "undoAIEdit", editId: "attached"}).status).toBe("undone")
      expect(editor.toHTML(true)).toBe("<p>Keep</p>")
    })
  })

  it("resolves attachment references in targeted attributes and rejects missing or incompatible files", async () => {
    await withAIEditor('<img alt="Portrait">', editor => {
      const state = editor.features.state.actions
      const target = aiElementTarget(editor, "img")
      const file = new File(["photo"], "Portrait.png", {type: "image/png"})
      const html = new File(["<p>Text</p>"], "page.html", {type: "text/html"})
      const attachmentFiles = [{id: "photo", file}, {id: "page", file: html}]
      const operations = (src: string): AIChangeOperation[] => [{type: "set_attributes", target, attributes: {src}}]
      const check = (src: string) => state.checkAIOperations({type: "checkAIOperations", operations: operations(src), attachmentFiles})
      expect(() => check("attachment:missing")).toThrow("No attached file matches")
      expect(() => check("attachment:page")).toThrow("Offer it as a download")
      expect(state.previewAIOperations({type: "previewAIOperations", editId: "set-src", summary: "Add the photo.",
        operations: operations("attachment:photo"), attachmentFiles}).status).toBe("previewing")
      const url = document.querySelector("img")!.getAttribute("src")!
      expect(state.acceptAIEdit({type: "acceptAIEdit", editId: "set-src"}).status).toBe("applied")
      expect(editor.mediaSourceBlob(url)).toBe(file)
    })
  })

  it.each([null, [7]])("rejects malformed widget capabilities: %j", async availableWidgets => {
    await withAIEditor("<p>Keep</p>", editor => {
      const state = editor.features.state.actions
      expect(() => state.previewAIOperations({type: "previewAIOperations", editId: "capabilities", summary: "Invalid", availableWidgets: availableWidgets as never, operations: [
        {type: "set_text", target: aiElementTarget(editor, "p"), text: "New"},
      ]})).toThrow("Invalid widget capabilities")
      expect(editor.toHTML(true)).toBe("<p>Keep</p>")
    })
  })
})

describe("Focused AI proposals", () => {
  it("reviews authored attribute changes while preserving surrounding document nodes", async () => {
    await withAIEditor('<p title="Old" lang="en">Keep</p><!--retain--><blockquote>Other</blockquote>', async editor => {
      const paragraph = document.querySelector("p")!
      const comment = paragraph.nextSibling
      const blockquote = document.querySelector("blockquote")
      const state = editor.features.state.actions
      state.previewAIOperations({type: "previewAIOperations", editId: "attributes", summary: "Describe the paragraph", operations: [
        {type: "set_attributes", target: aiElementTarget(editor, "p"), attributes: {title: "New", lang: null, "aria-label": "Description"}},
      ]})
      expect(document.querySelector("p")).toBe(paragraph)
      expect(paragraph.getAttribute("title")).toBe("New")
      expect(paragraph.hasAttribute("lang")).toBe(false)
      expect(paragraph.getAttribute("aria-label")).toBe("Description")
      await new Promise<void>(resolve => queueMicrotask(resolve))
      expect(state.gotoAIEdit({type: "gotoAIEdit", editId: "attributes"})).toMatchObject({status: "located"})
      state.acceptAIEdit({type: "acceptAIEdit", editId: "attributes"})
      expect(document.querySelector("p")).toBe(paragraph)
      expect(paragraph.nextSibling).toBe(comment)
      expect(document.querySelector("blockquote")).toBe(blockquote)
      expect(editor.toHTML(true)).toBe('<p title="New" aria-label="Description">Keep</p><!--retain--><blockquote>Other</blockquote>')
      expect((presentationStateElements(document, "ai-preview-change")[0] ?? null)).toBeNull()
      expect(editor.appendix.querySelector(".◆ai-review-toolbar")).toBeNull()
    })
  })

  it.each([
    {prompt: "Add a hologram widget", invalid: "<invented-hologram></invented-hologram>", diagnostic: "unavailable", html: "<details><summary>Explore the idea</summary><p>Compare what you observe.</p></details>", summary: "Add a native interactive activity because the requested widget is unavailable."},
  ])("repairs a proposal for '$prompt' privately and queues a real document change", async ({prompt, invalid, diagnostic, html, summary}) => {
    await withAIEditor("<p>Existing introduction</p><!--preserve-->", async editor => {
      let round = 0, target = "", proposalId = ""
      const state = editor.features.state.actions
      const message = (value: unknown) => new Response(JSON.stringify({choices: [{message: value}]}), {headers: {"content-type": "application/json"}})
      const toolCall = (id: string, name: string, args: unknown) => ({id, type: "function", function: {name, arguments: JSON.stringify(args)}})
      const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(init!.body as string)
        switch(++round) {
          case 1: return message({content: "Which approach would you like?"})
          case 2: return message({tool_calls: [toolCall("read", "inspect_elements", {selector: "p"}), toolCall("catalog", "list_widgets", {})]})
          case 3:
            target = JSON.parse(body.messages.find((item: any) => item.role === "tool" && item.tool_call_id === "read").content).elements[0].target
            return message({tool_calls: [toolCall("invalid", "queue_document_change", {summary, operations: [{type: "insert_html", target, position: "after", html: invalid}]})]})
          default:
            expect(JSON.parse(body.messages.at(-1).content)).toMatchObject({status: "error", message: expect.stringContaining(diagnostic)})
            expect(editor.toHTML(true)).toBe("<p>Existing introduction</p><!--preserve-->")
            return message({tool_calls: [toolCall("repaired", "queue_document_change", {summary, operations: [{type: "insert_html", target, position: "after", html}]})]})
        }
      })
      const result = await completeAIConversation({provider: createAIProvider("ollama"), model: "test", effort: "low", messages: [{role: "user", content: prompt}], fetch,
        toolHandler: async call => {
          if(call.name === "read_editor_capabilities") return state.readAIEditorCapabilities({type: "readAIEditorCapabilities"})
          if(call.name === "inspect_elements") return state.inspectAIElements({...call.arguments, type: "inspectAIElements"})
          if(call.name === "list_widgets") return {members: [], total: 0}
          // The client checks each change first; the check refuses the invalid one as the preview would.
          if(call.name === "check_document_change") return state.checkAIOperations({type: "checkAIOperations", operations: call.arguments.operations as AIChangeOperation[]})
          if(call.name !== "queue_document_change") throw new Error("Unexpected tool")
          const result = state.previewAIOperations({type: "previewAIOperations", editId: call.id, summary: call.arguments.summary as string, operations: call.arguments.operations as AIChangeOperation[]})
          expect(result.status).toBe("previewing")
          proposalId = call.id
          return {status: "queued", proposalId}
        },
      })
      expect(result).toBe(`Queued: ${summary}`)
      expect(fetch).toHaveBeenCalledTimes(4)
      const documentHTML = html.replace("<h2>", '<h2 id="practice">')
      expect(editor.toHTML(true)).toBe(`<p>Existing introduction</p>${documentHTML}<!--preserve-->`)
      expect(editor.doc.body.toString()).not.toContain(html)
      state.acceptAIEdit({type: "acceptAIEdit", editId: proposalId})
      expect(editor.toHTML(true)).toContain(documentHTML)
    })
  })

  it("flattens proposed sections while preserving existing unfamiliar widgets", async () => {
    await withAIEditor('<section><p>Before</p><authored-widget answer="7"></authored-widget></section>', editor => {
      const target = aiElementTarget(editor, "p")
      const widget = document.querySelector("authored-widget")
      const state = editor.features.state.actions
      state.previewAIOperations({type: "previewAIOperations", editId: "authored", summary: "Revise the paragraph.", operations: [
        {type: "replace_html", target, html: '<section style="display:grid"><div><p>After</p></div></section>'},
      ]})
      expect(document.body.firstElementChild?.outerHTML).toBe("<p>After</p>")
      expect(document.querySelector("authored-widget")).toBe(widget)
      expect(widget?.getAttribute("answer")).toBe("7")
      state.acceptAIEdit({type: "acceptAIEdit", editId: "authored"})
      expect(editor.toHTML(true)).toBe('<p>After</p><authored-widget answer="7"></authored-widget>')
    })
  })

  it("preserves documented widget light-DOM structure without exposing its internals as edit targets", async () => {
    customElements.define("ai-public-content-widget", class extends HTMLElement {})
    await withAIEditor("<p>Introduction</p>", editor => {
      const target = aiElementTarget(editor, "p")
      editor.features.state.actions.previewAIOperations({type: "previewAIOperations", editId: "widget-light-dom", summary: "Add an exercise.", availableWidgets: ["ai-public-content-widget"], operations: [
        {type: "insert_html", target, position: "after", html: '<ai-public-content-widget><section slot="question"><label>Answer<input type="text"></label></section></ai-public-content-widget>'},
      ]})
      expect(document.querySelector("ai-public-content-widget > section[slot=question] input")).not.toBeNull()
      expect(editor.features.state.actions.inspectAIElements({type: "inspectAIElements", selector: "input"}).elements).toHaveLength(0)
    })
  })

  it("accepts a widget that initializes its configuration during review", async () => {
    customElements.define("ai-initializing-widget", class extends HTMLElement {
      connectedCallback() {
        queueMicrotask(() => { this.setAttribute("data-config", "initialized") })
      }
    })
    await withAIEditor("<p>Introduction</p>", async editor => {
      const state = editor.features.state.actions
      const editId = "initializing-widget"
      const target = aiElementTarget(editor, "p")
      state.previewAIOperations({type: "previewAIOperations", editId, summary: "Add an exercise.",
        availableWidgets: ["ai-initializing-widget"], operations: [
          {type: "insert_html", target, position: "after", html: "<ai-initializing-widget></ai-initializing-widget>"},
        ]})
      await Promise.resolve()
      const widget = document.querySelector("ai-initializing-widget")!
      expect(widget.getAttribute("data-config")).toBe("initialized")
      expect(editor.doc.body.toString()).not.toContain("ai-initializing-widget")
      const remote = new Y.XmlElement("p")
      remote.insert(0, [new Y.XmlText("Remote edit")])
      editor.doc.doc.transact(() => editor.doc.body.insert(0, [remote]), "remote-client")
      expect(state.acceptAIEdit({type: "acceptAIEdit", editId}).status).toBe("applied")
      expect(document.querySelector("ai-initializing-widget")).toBe(widget)
      expect(editor.doc.body.toString()).toContain('data-config="initialized"')
      expect(editor.doc.body.toString()).toContain("Remote edit")
      expect(editor.isEditingLocked).toBe(false)
    })
  })

  it("discards the preview and unlocks editing when a collaborator changes a touched widget", async () => {
    customElements.define("ai-conflicting-widget", class extends HTMLElement {})
    await withAIEditor('<ai-conflicting-widget data-config="before"></ai-conflicting-widget><p>Before</p>', editor => {
      const state = editor.features.state.actions
      const editId = "conflicting-widget"
      state.previewAIOperations({type: "previewAIOperations", editId, summary: "Name the widget.", availableWidgets: ["ai-conflicting-widget"], operations: [
        {type: "set_attributes", target: aiElementTarget(editor, "ai-conflicting-widget"), attributes: {title: "AI title"}},
      ]})
      const widget = document.querySelector<HTMLElement>("ai-conflicting-widget")!
      const sourceWidget = editor.doc.body.get(0) as Y.XmlElement
      editor.doc.doc.transact(() => sourceWidget.setAttribute("data-config", "remote"), "remote-client")
      expect(() => state.acceptAIEdit({type: "acceptAIEdit", editId})).toThrow("configuration changed during review")
      expect(widget.getAttribute("data-config")).toBe("remote")
      expect(widget.hasAttribute("title")).toBe(false)
      expect(editor.isEditingLocked).toBe(false)
      expect(editor.appendix.querySelector(".◆ai-review-toolbar")).toBeNull()
      expect(editor.doc.hasCapturedChange(editId)).toBe(false)

      state.previewAIDocument({type: "previewAIDocument", editId: "next", summary: "New proposal.", html: "<p>Next</p>"})
      expect(state.rejectAIEdit({type: "rejectAIEdit", editId: "next"}).status).toBe("rejected")
    })
  })

  it("previews targeted changes privately, preserves node identity, merges remote edits, and selectively undoes", async () => {
    await withAIEditor('<p class="authored">Before</p><!--keep--><unknown-widget answer="7"></unknown-widget>', async editor => {
      const paragraph = document.querySelector("p")!, widget = document.querySelector("unknown-widget")!, comment = paragraph.nextSibling
      const target = aiElementTarget(editor, "p")
      editor.getActionHandler("previewAIOperations")({type: "previewAIOperations", editId: "focused", summary: "Update the paragraph", operations: [
        {type: "set_text", target, text: "After"}, {type: "set_styles", target, styles: {color: "red"}},
      ]})
      expect(paragraph.textContent).toBe("After")
      expect(editor.doc.body.toString()).toContain("Before")
      expect(document.querySelector("unknown-widget")).toBe(widget)
      expect(paragraph.nextSibling).toBe(comment)
      const remote = new Y.XmlElement("blockquote")
      remote.insert(0, [new Y.XmlText("Remote")])
      editor.doc.doc.transact(() => editor.doc.body.insert(editor.doc.body.length, [remote]), "remote-client")
      editor.getActionHandler("acceptAIEdit")({type: "acceptAIEdit", editId: "focused"})
      expect(document.querySelector("p")).toBe(paragraph)
      expect(document.querySelector("unknown-widget")).toBe(widget)
      expect(editor.toHTML(true)).toContain("Remote")
      editor.getActionHandler("undoAIEdit")({type: "undoAIEdit", editId: "focused"})
      expect(paragraph.textContent).toBe("Before")
      expect(editor.toHTML(true)).toContain("Remote")
      expect(editor.toHTML(true)).not.toContain("◆")
    })
  })

  it("keeps a saved range attached to its original content when the user moves the caret", async () => {
    await withAIEditor('<p>Hello world</p><blockquote>Elsewhere</blockquote>', editor => {
      const text = document.querySelector("p")!.firstChild!, blockquote = document.querySelector("blockquote")!.firstChild!
      document.getSelection()!.setBaseAndExtent(text, 6, text, 11)
      const {selectionId} = editor.getActionHandler("readAISelection")({type: "readAISelection"}) as {selectionId: string}
      document.getSelection()!.setPosition(blockquote, 3)
      editor.getActionHandler("previewAIOperations")({type: "previewAIOperations", editId: "range", summary: "Emphasize the greeting", operations: [
        {type: "replace_selection", selectionId, html: "<strong>WebWriter</strong>"},
      ]})
      expect(editor.toHTML(true)).toBe("<p>Hello <strong>WebWriter</strong></p><blockquote>Elsewhere</blockquote>")
      editor.getActionHandler("rejectAIEdit")({type: "rejectAIEdit", editId: "range"})
      expect(editor.toHTML(true)).toBe("<p>Hello world</p><blockquote>Elsewhere</blockquote>")
    })
  })

  it("rejects replaced targets, incomplete reads, and invalid batches before changing content", async () => {
    await withAIEditor("<p>Before</p><blockquote>Keep</blockquote>", editor => {
      const target = aiElementTarget(editor, "p")
      const preview = editor.getActionHandler("previewAIOperations")
      expect(() => preview({type: "previewAIOperations", editId: "invalid", summary: "Edit", operations: [
        {type: "set_text", target, text: "After"}, {type: "set_attributes", target, attributes: {onclick: "unsafe()"}},
      ]})).toThrow()
      expect(editor.toHTML(true)).toBe("<p>Before</p><blockquote>Keep</blockquote>")
      const incomplete = editor.getActionHandler("readAIDocument")({type: "readAIDocument", limit: 2}) as {target: string}
      expect(() => preview({type: "previewAIOperations", editId: "incomplete", summary: "Edit", operations: [{type: "replace_document", target: incomplete.target, html: "<p>After</p>"}]})).toThrow("incomplete")
      document.querySelector("p")!.outerHTML = "<p>Replacement</p>"
      expect(() => preview({type: "previewAIOperations", editId: "stale", summary: "Edit", operations: [{type: "set_text", target, text: "After"}]})).toThrow("target changed")
      expect(editor.toHTML(true)).toContain("Replacement")
    })
  })

  it("rolls back an entire batch when applying a later operation fails", async () => {
    await withAIEditor("<p>Before</p>", editor => {
      const target = aiElementTarget(editor, "p")
      vi.spyOn(editor.features.manipulation, "setElementStyles").mockImplementation(() => { throw new Error("Concurrent change") })
      expect(() => editor.getActionHandler("previewAIOperations")({type: "previewAIOperations", editId: "rollback", summary: "Edit", operations: [
        {type: "set_text", target, text: "After"}, {type: "set_styles", target, styles: {color: "red"}},
      ]})).toThrow("Concurrent change")
      expect(editor.toHTML(true)).toBe("<p>Before</p>")
      expect(editor.isEditingLocked).toBe(false)
      expect(editor.appendix.querySelector(".◆ai-review-toolbar")).toBeNull()
    })
  })

  it("inserts ordered siblings and contextual table content without unwrapping supported elements", async () => {
    await withAIEditor('<table><tbody><tr><td>A</td></tr></tbody></table><p>End</p>', editor => {
      const row = aiElementTarget(editor, "tr"), paragraph = aiElementTarget(editor, "p")
      editor.getActionHandler("previewAIOperations")({type: "previewAIOperations", editId: "insert", summary: "Add content", operations: [
        {type: "insert_html", target: row, position: "append", html: "<td>B</td>"},
        {type: "insert_html", target: row, position: "append", html: "<td>C</td>"},
        {type: "insert_html", target: paragraph, position: "before", html: "<hgroup><h2>Heading</h2><p>Subtitle</p></hgroup><dialog open><p>Dialog</p></dialog>"},
        {type: "replace_html", target: paragraph, html: '<svg xmlns="http://www.w3.org/2000/svg"><circle r="5" /></svg>'},
      ]})
      expect(Array.from(document.querySelectorAll("td"), node => node.textContent)).toEqual(["A", "B", "C"])
      expect(document.querySelector("hgroup h2")?.textContent).toBe("Heading")
      expect(document.querySelector("dialog p")?.textContent).toBe("Dialog")
      expect(document.querySelector("circle")?.namespaceURI).toBe("http://www.w3.org/2000/svg")
    })
  })

  it("rejects unknown widgets and no-op proposals", async () => {
    await withAIEditor("<p>Before</p>", editor => {
      let target = aiElementTarget(editor, "p")
      const preview = editor.getActionHandler("previewAIOperations")
      expect(() => preview({type: "previewAIOperations", editId: "widget", summary: "Add widget", operations: [{type: "insert_html", target, position: "after", html: "<invented-widget></invented-widget>"}]})).toThrow("unavailable or undocumented")
      expect(() => preview({type: "previewAIOperations", editId: "noop", summary: "Edit", operations: [{type: "set_text", target, text: "Before"}]})).toThrow("does not change")
    })
  })
})

describe("StateFeature", () => {
  it("expires old DOM read targets while keeping the newest target usable", async () => {
    await withAIEditor("<p>Keep</p>", editor => {
      const state = editor.features.state.actions
      const oldest = state.readAIDocument({type: "readAIDocument"}).target
      let newest = oldest
      for(let index = 0; index < 1000; index++) newest = state.readAIDocument({type: "readAIDocument"}).target
      expect(() => state.readAIDocument({type: "readAIDocument", target: oldest})).toThrow("Unknown target")
      expect(state.readAIDocument({type: "readAIDocument", target: newest})).toMatchObject({html: "<p>Keep</p>"})
      expect(editor.toHTML(true)).toBe("<p>Keep</p>")
    })
  })

  it("expires saved selections without making the live selection an implicit edit target", async () => {
    await withAIEditor("<p>Before</p>", editor => {
      const state = editor.features.state.actions
      const text = document.querySelector("p")!.firstChild!
      document.getSelection()!.setBaseAndExtent(text, 0, text, 3)
      const oldest = state.readAISelection({type: "readAISelection"}).selectionId!
      for(let index = 0; index < 32; index++) state.readAISelection({type: "readAISelection"})
      expect(() => state.previewAIOperations({type: "previewAIOperations", editId: "expired", summary: "Invalid", operations: [{type: "replace_selection", selectionId: oldest, html: "New"}]})).toThrow("saved selection changed")
      expect(document.getSelection()!.toString()).toBe("Bef")
      expect(editor.toHTML(true)).toBe("<p>Before</p>")
    })
  })

  it("reads atomic widget outlines without exposing children and identifies writable head fields", async () => {
    await withAIEditor('<read-outline-widget><p>Private</p></read-outline-widget>', editor => {
      const state = editor.features.state.actions
      const target = aiElementTarget(editor, "read-outline-widget")
      const result = state.readAIDocument({type: "readAIDocument", target, mode: "outline", includeHead: true})
      expect(result).toMatchObject({nodes: [], total: 0, truncated: false, headWritable: ["title"]})
      expect(result).toHaveProperty("head", expect.any(Object))
      expect(result).toHaveProperty("nextOffset", undefined)
      expect(state.readAIEditorCapabilities({type: "readAIEditorCapabilities", topic: "styles"})).toMatchObject({writes: expect.stringContaining("read-only")})
    })
  })

  it("rejects truncated selection replacements without opening a preview", async () => {
    await withAIEditor(`<p>${"x".repeat(100001)}</p>`, editor => {
      const state = editor.features.state.actions
      const text = document.querySelector("p")!.firstChild!
      document.getSelection()!.setBaseAndExtent(text, 0, text, 100001)
      const result = state.readAISelection({type: "readAISelection"})
      expect(result.truncated).toBe(true)
      expect(result.html).toHaveLength(100000)
      expect(() => state.previewAIOperations({type: "previewAIOperations", editId: "truncated", summary: "Invalid", operations: [{type: "replace_selection", selectionId: result.selectionId!, html: "New"}]})).toThrow("saved selection changed")
      expect(text.textContent).toHaveLength(100001)
      expect(editor.isEditingLocked).toBe(false)
    })
  })

  it.each([7, "x".repeat(1000001)])("rejects invalid replacement HTML before parsing it", async html => {
    await withAIEditor("<p>Keep</p>", editor => {
      expect(() => editor.features.state.actions.replaceAIDocument({type: "replaceAIDocument", html: html as string})).toThrow(typeof html === "string" ? RangeError : TypeError)
      expect(editor.toHTML(true)).toBe("<p>Keep</p>")
      expect(editor.isEditingLocked).toBe(false)
    })
  })

  it("rejects a saved range inside an atomic widget even if native Selection points into it", async () => {
    await withAIEditor('<selection-guard-widget><p>Private</p></selection-guard-widget>', editor => {
      const state = editor.features.state.actions
      const text = document.querySelector("p")!.firstChild!
      document.getSelection()!.setBaseAndExtent(text, 0, text, 3)
      const selectionId = state.readAISelection({type: "readAISelection"}).selectionId!
      expect(() => state.previewAIOperations({type: "previewAIOperations", editId: "private-range", summary: "Invalid", operations: [{type: "replace_selection", selectionId, html: "New"}]})).toThrow("whole atomic element")
      expect(editor.toHTML(true)).toBe('<selection-guard-widget><p>Private</p></selection-guard-widget>')
    })
  })

  it("fills an empty pending HTML replacement while preserving unrelated content and a valid selection", async () => {
    await withAIEditor("<p>Remove</p><p>Keep</p>", editor => {
      const state = editor.features.state.actions
      const keep = document.querySelectorAll("p")[1]
      document.getSelection()!.setPosition(document.querySelector("p")!.firstChild!, 2)
      state.beginHTMLSelectionEdit({type: "beginHTMLSelectionEdit"})
      state.setHTMLSelectionEditPending({type: "setHTMLSelectionEditPending", pending: true})
      expect(state.applyHTMLSelectionEdit({type: "applyHTMLSelectionEdit", html: ""})).toMatchObject({status: "applied"})
      expect(document.body.lastElementChild).toBe(keep)
      expect(editor.toHTML(true)).toBe("<p></p><p>Keep</p>")
      expect(document.getSelection()!.anchorNode?.isConnected).toBe(true)
      expect(document.getSelection()!.focusNode?.isConnected).toBe(true)
      expect(editor.isEditingLocked).toBe(false)
    })
  })

  it("requires a started HTML edit and makes repeated pending-state transitions idempotent", async () => {
    await withAIEditor("<p>Keep</p>", editor => {
      const state = editor.features.state.actions
      expect(() => state.setHTMLSelectionEditPending({type: "setHTMLSelectionEditPending", pending: true})).toThrow("has not started")
      expect(() => state.applyHTMLSelectionEdit({type: "applyHTMLSelectionEdit", html: "<p>New</p>"})).toThrow("no pending")
      document.getSelection()!.setPosition(document.querySelector("p")!.firstChild!, 2)
      state.beginHTMLSelectionEdit({type: "beginHTMLSelectionEdit"})
      for(const pending of [false, true, true, false, false]) {
        expect(state.setHTMLSelectionEditPending({type: "setHTMLSelectionEditPending", pending})).toEqual({pending})
        expect(editor.isEditingLocked).toBe(pending)
      }
      state.discardHTMLSelectionEdit({type: "discardHTMLSelectionEdit"})
      expect(editor.toHTML(true)).toBe("<p>Keep</p>")
    })
  })

  it.each([
    {name: "remove body", operation: (body: string, _paragraph: string) => ({type: "remove", target: body}), error: "Cannot remove"},
    {name: "move body", operation: (body: string, paragraph: string) => ({type: "move", target: body, destination: paragraph, position: "before"}), error: "Cannot move"},
    {name: "insert outside body", operation: (body: string, _paragraph: string) => ({type: "insert_html", target: body, position: "before", html: "<p>New</p>"}), error: "outside"},
    {name: "replace_html on body", operation: (body: string, _paragraph: string) => ({type: "replace_html", target: body, html: "<p>New</p>"}), error: "replace_document"},
    {name: "replace_document on paragraph", operation: (_body: string, paragraph: string) => ({type: "replace_document", target: paragraph, html: "<p>New</p>"}), error: "replace_document"},
    {name: "move into itself", operation: (_body: string, paragraph: string) => ({type: "move", target: paragraph, destination: paragraph, position: "append"}), error: "itself"},
    {name: "set body text", operation: (body: string, _paragraph: string) => ({type: "set_text", target: body, text: "New"}), error: "text-only"},
    {name: "style attribute", operation: (_body: string, paragraph: string) => ({type: "set_attributes", target: paragraph, attributes: {style: "color:red"}}), error: "set_styles"},
    {name: "numeric attribute", operation: (_body: string, paragraph: string) => ({type: "set_attributes", target: paragraph, attributes: {title: 7}}), error: "strings/null"},
    {name: "unresolved widget", operation: (_body: string, paragraph: string) => ({type: "insert_widget", target: paragraph, position: "after", memberId: "missing"}), error: "Resolve the widget package"},
    {name: "customized built-in", operation: (_body: string, paragraph: string) => ({type: "insert_html", target: paragraph, position: "after", html: '<p is="custom-paragraph">New</p>'}), error: "Customized built-in"},
    {name: "unsupported insertion", operation: (_body: string, paragraph: string) => ({type: "insert_html", target: paragraph, position: "after", html: '<object data="example"></object>'}), error: "unsupported active content"},
  ])("rejects $name before starting a review", async ({operation, error}) => {
    await withAIEditor('<p class="authored">Before</p><!--keep--><blockquote>Stable</blockquote>', editor => {
      const state = editor.features.state.actions
      const body = state.readAIDocument({type: "readAIDocument"}).target
      const paragraph = aiElementTarget(editor, "p")
      const nodes = Array.from(document.body.childNodes)
      const authored = editor.toHTML(true)
      expect(() => state.previewAIOperations({type: "previewAIOperations", editId: "invalid-operation", summary: "Invalid", operations: [operation(body, paragraph) as AIChangeOperation]})).toThrow(error)
      expect(Array.from(document.body.childNodes)).toEqual(nodes)
      expect(editor.toHTML(true)).toBe(authored)
      expect(editor.isEditingLocked).toBe(false)
      expect(editor.appendix.querySelector(".◆ai-review-toolbar")).toBeNull()
    })
  })

  it("styles a widget host like any element and leaves its internals alone", async () => {
    await withAIEditor('<guard-widget><p>Private</p></guard-widget><p>Keep</p>', editor => {
      const state = editor.features.state.actions
      const widget = aiElementTarget(editor, "guard-widget")
      expect(state.previewAIOperations({type: "previewAIOperations", editId: "widget-style", summary: "Frame the widget.",
        operations: [{type: "set_styles", target: widget, styles: {"margin-top": "1em"}}]})).toMatchObject({status: "previewing"})
      state.acceptAIEdit({type: "acceptAIEdit", editId: "widget-style"})
      expect(document.querySelector<HTMLElement>("guard-widget")!.style.marginTop).toBe("1em")
      expect(document.querySelector("guard-widget")!.innerHTML).toBe("<p>Private</p>")
    })
  })

  it.each(["attributes", "prepend", "text"] as const)("protects atomic widget internals from %s operations", async kind => {
    await withAIEditor('<guard-widget><p>Private</p></guard-widget><p>Keep</p>', editor => {
      const widget = aiElementTarget(editor, "guard-widget")
      const operations: AIChangeOperation[] = kind === "attributes"
        ? [{type: "set_attributes", target: widget, attributes: {title: "New"}}]
        : kind === "text" ? [{type: "set_text", target: widget, text: "New"}]
        : [{type: "insert_html", target: widget, position: "prepend", html: "<p>New</p>"}]
      const before = editor.toHTML(true)
      expect(() => editor.features.state.actions.previewAIOperations({type: "previewAIOperations", editId: "widget-guard", summary: "Invalid", operations})).toThrow(kind === "prepend" ? "is edited as one unit: insert before or after it, or, to change what it contains, replace the whole element with replace_html" : kind === "text" ? "text-only" : "read_widget_reference")
      expect(editor.toHTML(true)).toBe(before)
      expect(editor.isEditingLocked).toBe(false)
    })
  })

  it("rejects an overlapping saved selection batch and restores observation after rollback", async () => {
    await withAIEditor("<p>Hello world</p><blockquote>Keep</blockquote>", editor => {
      const state = editor.features.state.actions
      const paragraph = document.querySelector("p")!
      const target = aiElementTarget(editor, "p")
      document.getSelection()!.setBaseAndExtent(paragraph.firstChild!, 0, paragraph.firstChild!, 5)
      const selectionId = state.readAISelection({type: "readAISelection"}).selectionId!
      expect(() => state.previewAIOperations({type: "previewAIOperations", editId: "overlap", summary: "Invalid", operations: [
        {type: "set_text", target, text: "Changed"},
        {type: "replace_selection", selectionId, html: "<strong>Hello</strong>"},
      ]})).toThrow("earlier operation")
      expect(editor.toHTML(true)).toBe("<p>Hello world</p><blockquote>Keep</blockquote>")
      expect(editor.isEditingLocked).toBe(false)
      paragraph.setAttribute("title", "Later")
      editor.doc.syncFromDOM()
      expect(editor.doc.body.toString()).toContain('title="Later"')
    })
  })

  it("rejects stale targets that move inside an atomic widget without changing their parent", async () => {
    await withAIEditor('<figure><p>Public</p></figure><guard-widget></guard-widget>', editor => {
      const target = aiElementTarget(editor, "p")
      document.querySelector("guard-widget")!.append(document.querySelector("figure")!)
      const authored = editor.toHTML(true)
      expect(() => editor.features.state.actions.previewAIOperations({type: "previewAIOperations", editId: "now-private", summary: "Invalid", operations: [{type: "set_text", target, text: "Changed"}]})).toThrow("Widget internals are atomic")
      expect(editor.toHTML(true)).toBe(authored)
    })
  })

  it("rejects overlapping removed targets without mutating any authored node", async () => {
    await withAIEditor('<figure id="figure"><p>Keep</p></figure><blockquote>Stable</blockquote>', editor => {
      const figure = aiElementTarget(editor, "figure"), paragraph = aiElementTarget(editor, "p")
      const nodes = Array.from(document.body.childNodes)
      expect(() => editor.features.state.actions.previewAIOperations({type: "previewAIOperations", editId: "removed-child", summary: "Invalid", operations: [
        {type: "remove", target: figure}, {type: "set_text", target: paragraph, text: "Changed"},
      ]})).toThrow("overlap")
      expect(Array.from(document.body.childNodes)).toEqual(nodes)
      expect(editor.toHTML(true)).toBe('<figure id="figure"><p>Keep</p></figure><blockquote>Stable</blockquote>')
    })
  })

  it.each(["accept", "reject", "undo"] as const)("rejects stale %s review IDs without altering the document", async action => {
    await withAIEditor("<p>Before</p>", editor => {
      const state = editor.features.state.actions
      const authored = editor.toHTML(true)
      if(action === "accept") expect(() => state.acceptAIEdit({type: "acceptAIEdit", editId: "missing"})).toThrow("no longer")
      else if(action === "reject") expect(() => state.rejectAIEdit({type: "rejectAIEdit", editId: "missing"})).toThrow("no longer")
      else expect(state.undoAIEdit({type: "undoAIEdit", editId: "missing"})).toEqual({status: "unavailable"})
      expect(state.gotoAIEdit({type: "gotoAIEdit", editId: "missing"}).status).toBe("unavailable")
      expect(editor.toHTML(true)).toBe(authored)
    })
  })

  it("keeps a pending review when a second proposal or HTML edit is attempted", async () => {
    await withAIEditor("<p>Before</p>", editor => {
      const state = editor.features.state.actions
      state.previewAIDocument({type: "previewAIDocument", editId: "first", summary: "Change", html: "<p>After</p>"})
      expect(() => state.previewAIDocument({type: "previewAIDocument", editId: "second", summary: "Change", html: "<p>Other</p>"})).toThrow("already awaiting")
      expect(() => state.beginHTMLSelectionEdit({type: "beginHTMLSelectionEdit"})).toThrow("Finish reviewing")
      expect(() => state.undoAIEdit({type: "undoAIEdit", editId: "first"})).toThrow("Finish reviewing")
      expect(editor.toHTML(true)).toBe("<p>After</p>")
      state.rejectAIEdit({type: "rejectAIEdit", editId: "first"})
      expect(editor.toHTML(true)).toBe("<p>Before</p>")
      expect(editor.isEditingLocked).toBe(false)
    })
  })

  it.each([
    {kind: "caret", anchorPath: [0, 0], anchorOffset: 2, focusPath: [0, 0], focusOffset: 2},
    {kind: "forward range", anchorPath: [0, 0], anchorOffset: 1, focusPath: [2, 0], focusOffset: 3},
    {kind: "backward range", anchorPath: [2, 0], anchorOffset: 3, focusPath: [0, 0], focusOffset: 1},
    {kind: "element", anchorPath: [], anchorOffset: 3, focusPath: [], focusOffset: 4},
    {kind: "gap", anchorPath: [], anchorOffset: 3, focusPath: [], focusOffset: 3},
  ])("round-trips a $kind through a cloned snapshot without normalizing authored DOM", async ({anchorPath, anchorOffset, focusPath, focusOffset}) => {
    document.body.innerHTML = '<p class="authored">Before</p><!--keep--><p>After</p><snapshot-widget value="7"><span>Private</span></snapshot-widget><svg viewBox="0 0 10 10"><path d="M0 0L10 10"></path></svg>'
    const point = (path: number[]) => path.reduce<Node>((node, index) => node.childNodes[index], document.body)
    const editor = new DOMEditor()
    let snapshot: EditorStateSnapshot
    let authored: string
    try {
      document.getSelection()!.setBaseAndExtent(point(anchorPath), anchorOffset, point(focusPath), focusOffset)
      authored = editor.toHTML(true)
      snapshot = structuredClone(await editor.getActionHandler("snapshotState")({type: "snapshotState"})) as EditorStateSnapshot
      expect(snapshot.update).toBeInstanceOf(Uint8Array)
    }
    finally { editor.destroy() }
    document.body.replaceChildren()
    const restored = new DOMEditor({initialState: snapshot})
    try {
      const selection = document.getSelection()!
      expect(restored.toHTML(true)).toBe(authored)
      expect(selection.anchorNode).toBe(point(anchorPath))
      expect(selection.anchorOffset).toBe(anchorOffset)
      expect(selection.focusNode).toBe(point(focusPath))
      expect(selection.focusOffset).toBe(focusOffset)
      expect(document.querySelector("svg")!.namespaceURI).toBe("http://www.w3.org/2000/svg")
      expect(document.body.childNodes[1].nodeType).toBe(Node.COMMENT_NODE)
      expect(restored.toHTML(true)).not.toContain("◆")
    }
    finally { restored.destroy() }
  })

  it.each([
    {type: "readAIDocument", mode: "invalid"},
    {type: "readAIDocument", includeHead: "yes"},
    {type: "inspectAIElements", selector: 1},
    {type: "inspectAIElements", selector: "x".repeat(1001)},
    {type: "inspectAIElements", targets: "target"},
    {type: "inspectAIElements", targets: Array(51).fill("target")},
    {type: "inspectAIElements", targets: [1]},
    {type: "inspectAIElements", selector: "p", properties: "color"},
    {type: "inspectAIElements", selector: "p", properties: Array(51).fill("color")},
    {type: "inspectAIElements", selector: "p", properties: [1]},
    {type: "inspectAIElements", selector: "p", properties: ["x".repeat(101)]},
    {type: "inspectAIElements"},
    {type: "readAIEditorCapabilities", topic: "invalid"},
    {type: "beginHTMLSelectionEdit", path: [-1]},
    {type: "beginHTMLSelectionEdit", path: [0.5]},
    {type: "beginHTMLSelectionEdit", path: "0"},
    {type: "setHTMLSelectionEditPending", pending: "yes"},
  ])("rejects malformed $type inputs without changing state: %j", async options => {
    await withAIEditor('<p class="authored">Keep</p><!--keep-->', editor => {
      const paragraph = document.querySelector("p")!
      document.getSelection()!.setPosition(paragraph.firstChild!, 2)
      const authored = editor.toHTML(true)
      const handler = editor.getActionHandler(options.type as any)
      expect(() => handler(options as any)).toThrow(TypeError)
      expect(editor.toHTML(true)).toBe(authored)
      expect(document.querySelector("p")).toBe(paragraph)
      expect(document.getSelection()!.anchorNode).toBe(paragraph.firstChild)
      expect(document.getSelection()!.anchorOffset).toBe(2)
      expect(editor.isEditingLocked).toBe(false)
      expect(editor.features.state.isHTMLSelectionEditPending).toBe(false)
    })
  })

  it.each(["disable", "destroy"] as const)("cleans a detached pending HTML target on %s", async ending => {
    await withAIEditor('<p class="authored">Selected</p><p>Keep</p>', editor => {
      const paragraph = document.querySelector("p")!
      const keep = document.querySelectorAll("p")[1]
      document.getSelection()!.setPosition(paragraph.firstChild!, 2)
      editor.features.state.actions.beginHTMLSelectionEdit({type: "beginHTMLSelectionEdit"})
      editor.features.state.actions.setHTMLSelectionEditPending({type: "setHTMLSelectionEditPending", pending: true})
      expect(editor.isEditingLocked).toBe(true)
      expect(hasPresentationState(paragraph, "html-source-pending")).toBe(true)
      paragraph.remove()
      if(ending === "disable") editor.features.state.disable()
      else editor.destroy()
      expect(paragraph.classList.contains("authored")).toBe(true)
      expect(hasPresentationState(paragraph, "html-source-pending")).toBe(false)
      expect(hasPresentationState(paragraph, "style-target-hovered")).toBe(false)
      if(ending === "disable") editor.features.selection.disable()
      expect(paragraph.className).toBe("authored")
      expect(hasPresentationState(document.documentElement, "html-source-review-active")).toBe(false)
      expect(editor.isEditingLocked).toBe(false)
      expect(keep.isConnected).toBe(true)
      expect(keep.textContent).toBe("Keep")
    })
  })

  it("reads paginated DOM targets without losing valid elements, comments, or authored attributes", () => {
    document.body.innerHTML = '<hgroup><h1>Title</h1></hgroup><!--keep--><dialog open><p>Body</p></dialog>'
    document.documentElement.lang = "en-GB"
    const editor = new DOMEditor()
    const read = editor.getActionHandler("readAIDocument")
    const first = read({type: "readAIDocument", limit: 12}) as any
    const second = read({type: "readAIDocument", offset: first.nextOffset}) as any
    expect(first.truncated).toBe(true)
    expect(first).toMatchObject({nodeType: Node.ELEMENT_NODE, tagName: "body", htmlScope: "contents", language: "en-GB"})
    expect(first).not.toHaveProperty("text")
    expect(first.html + second.html).toBe(editor.toHTML(true))
    const outline = read({type: "readAIDocument", mode: "outline", limit: 1}) as any
    expect(outline.nodes[0].tagName).toBe("hgroup")
    expect(read({type: "readAIDocument", target: outline.nodes[0].target})).toMatchObject({html: '<hgroup><h1 id="title">Title</h1></hgroup>', truncated: false, tagName: "hgroup", htmlScope: "node"})
    // Out-of-range pages are clamped; a page that is not a number is still refused.
    expect(read({type: "readAIDocument", offset: -1})).toMatchObject({offset: 0})
    // @ts-expect-error Exercise runtime validation of a nonnumeric offset from an external caller.
    expect(() => read({type: "readAIDocument", offset: "first"})).toThrow("nonnegative integer offset")
    document.documentElement.removeAttribute("lang")
    expect(read({type: "readAIDocument"})).not.toHaveProperty("language")
    editor.destroy()
  })

  it("reads compact head metadata with a title-only BODY target", async () => {
    await withAIEditor("<p>Large body content</p>", editor => {
      const state = editor.features.state.actions
      const read = state.readAIDocument({type: "readAIDocument", mode: "head"})
      expect(read).toMatchObject({mode: "head", head: {title: editor.features.head.title}, headWritable: ["title"]})
      expect(read).not.toHaveProperty("html")
      expect(read).not.toHaveProperty("review")
      const operations: AIChangeOperation[] = [{type: "set_document_title", target: read.target, text: "New title"}]
      expect(state.checkAIOperations({type: "checkAIOperations", operations})).toEqual({status: "checked", findings: []})
      expect(state.previewAIOperations({type: "previewAIOperations", editId: "head-title", summary: "Set title", operations}))
        .toMatchObject({status: "previewing"})
      state.rejectAIEdit({type: "rejectAIEdit", editId: "head-title"})
      const fresh = state.readAIDocument({type: "readAIDocument", mode: "head"})
      expect(() => state.previewAIOperations({type: "previewAIOperations", editId: "forbidden", summary: "Try body", operations: [
        {type: "set_text", target: fresh.target, text: "Oops"},
      ]})).toThrow("title-only")
    })
  })

  it("reads a lightweight BODY boundary and inserts around a large opaque widget", async () => {
    customElements.define("state-boundary-widget", class extends HTMLElement {})
    await withAIEditor(`${"x".repeat(12_879)}<state-boundary-widget><p>Opaque</p></state-boundary-widget>`, editor => {
      const state = editor.features.state.actions
      const widget = document.querySelector("state-boundary-widget")!
      const boundary = state.readAIDocument({type: "readAIDocument", mode: "boundary"})
      expect(boundary).toMatchObject({mode: "boundary", tagName: "body", childCount: 2, lastChild: {tagName: "state-boundary-widget", atomic: true}})
      expect(boundary).not.toHaveProperty("html")
      const append: AIChangeOperation[] = [{type: "insert_html", target: boundary.target, position: "append", html: "<p>After widget</p>"}]
      expect(state.checkAIOperations({type: "checkAIOperations", operations: append})).toMatchObject({status: "checked"})
      expect(state.previewAIOperations({type: "previewAIOperations", editId: "boundary-append", summary: "Append after widget", operations: append}))
        .toMatchObject({status: "previewing"})
      expect(document.querySelector("state-boundary-widget")).toBe(widget)
      expect(document.body.lastElementChild?.localName).toBe("p")
      state.rejectAIEdit({type: "rejectAIEdit", editId: "boundary-append"})

      const fresh = state.readAIDocument({type: "readAIDocument", mode: "boundary"})
      state.previewAIOperations({type: "previewAIOperations", editId: "boundary-batch", summary: "Append two paragraphs", operations: [
        {type: "insert_html", target: fresh.target, position: "append", html: "<p>First appended</p>"},
        {type: "insert_html", target: fresh.target, position: "append", html: "<p>Second appended</p>"},
      ]})
      expect(Array.from(document.body.children).slice(-2).map(node => node.textContent)).toEqual(["First appended", "Second appended"])
      state.rejectAIEdit({type: "rejectAIEdit", editId: "boundary-batch"})

      const current = state.readAIDocument({type: "readAIDocument", mode: "boundary"})
      state.previewAIOperations({type: "previewAIOperations", editId: "boundary-prepend", summary: "Prepend before widget", operations: [
        {type: "insert_html", target: current.target, position: "prepend", html: "<p>Before widget</p>"},
      ]})
      expect(document.querySelector("state-boundary-widget")).toBe(widget)
      expect(document.body.firstElementChild?.localName).toBe("p")
      state.rejectAIEdit({type: "rejectAIEdit", editId: "boundary-prepend"})
    })
  })

  it.each(["append", "prepend"] as const)("rejects a stale %s BODY boundary", async position => {
    await withAIEditor("<p>First</p><p>Last</p>", editor => {
      const state = editor.features.state.actions
      const boundary = state.readAIDocument({type: "readAIDocument", mode: "boundary"})
      const concurrent = document.createElement("p")
      concurrent.textContent = "Concurrent"
      if(position === "append") document.body.append(concurrent)
      else document.body.prepend(concurrent)
      const operations: AIChangeOperation[] = [{type: "insert_html", target: boundary.target, position, html: "<p>Proposed</p>"}]
      expect(() => state.checkAIOperations({type: "checkAIOperations", operations})).toThrow("target changed")
      expect(() => state.previewAIOperations({type: "previewAIOperations", editId: `stale-${position}`, summary: "Insert", operations})).toThrow("target changed")
    })
  })

  it.each([
    {type: "set_text", args: {text: "Changed"}},
    {type: "remove", args: {}},
    {type: "replace_html", args: {html: "<p>Replaced</p>"}},
    {type: "replace_document", args: {html: "<p>Replaced</p>"}},
    {type: "insert_html", args: {position: "before", html: "<p>Before</p>"}},
  ] as const)("allows boundary targets only for append/prepend insertions (%s)", async operation => {
    await withAIEditor("<p>Keep</p>", editor => {
      const state = editor.features.state.actions
      const boundary = state.readAIDocument({type: "readAIDocument", mode: "boundary"})
      const proposed = {type: operation.type, ...operation.args, target: boundary.target} as AIChangeOperation
      expect(() => state.checkAIOperations({type: "checkAIOperations", operations: [proposed]})).toThrow("BODY boundary target")
      expect(() => state.previewAIOperations({type: "previewAIOperations", editId: `forbidden-${operation.type}`, summary: "Invalid", operations: [proposed]})).toThrow("BODY boundary target")
      expect(document.body.innerHTML).toBe("<p>Keep</p>")
    })
  })

  it("inspects exact targets independently of the selection and excludes widget internals", () => {
    document.body.innerHTML = '<p style="text-align: right">Selected</p><blockquote class="authored ◆hover" style="text-align: left">Target</blockquote><read-probe><p>Private</p></read-probe>'
    const editor = new DOMEditor()
    const text = document.querySelector("p")!.firstChild!
    document.getSelection()!.setBaseAndExtent(text, 0, text, 8)
    const inspect = editor.getActionHandler("inspectAIElements")
    const result = inspect({type: "inspectAIElements", selector: "blockquote", properties: ["text-align"]}) as any
    expect(result.elements[0].style.inline["text-align"].value).toBe("left")
    expect(result.elements[0].attributes.class).toBe("authored")
    const all = inspect({type: "inspectAIElements", selector: "p"}) as any
    expect(all.elements).toHaveLength(1)
    const ref = result.elements[0].target
    document.querySelector("blockquote")!.remove()
    expect(() => inspect({type: "inspectAIElements", targets: [ref]})).toThrow("target changed")
    editor.destroy()
  })

  it("reports capability restrictions and distinguishes absent selections from carets", () => {
    document.body.innerHTML = "<p>Text</p>"
    const editor = new DOMEditor()
    const capabilities = editor.getActionHandler("readAIEditorCapabilities")({type: "readAIEditorCapabilities", topic: "elements"}) as any
    expect(capabilities.elements.script.intentionallyRestricted).toBe(true)
    expect(capabilities.elements.dialog.aiInsertion).toBe(true)
    vi.spyOn(document, "getSelection").mockReturnValueOnce(null)
    expect(editor.getActionHandler("readAISelection")({type: "readAISelection"})).toMatchObject({kind: "none"})
    document.getSelection()!.setPosition(document.querySelector("p")!.firstChild!, 2)
    expect(editor.getActionHandler("readAISelection")({type: "readAISelection"})).toMatchObject({kind: "caret", selectionId: expect.any(String), context: {tagName: "p"}})
    editor.destroy()
  })
  it("rejects unchanged proposals without retaining a preview or review lock", () => {
    document.body.innerHTML = "<p>Unchanged</p>"
    const editor = new DOMEditor()
    expect(() => editor.getActionHandler("previewAIDocument")({
      type: "previewAIDocument", editId: "noop", summary: "No change", html: "<p>Unchanged</p>",
    })).toThrow("does not change")
    expect(editor.appendix.querySelector(".◆ai-review-toolbar")).toBeNull()
    expect(editor.toHTML(true)).toBe("<p>Unchanged</p>")
    editor.destroy()
  })
  it("does not construct widgets while serializing an AI selection", async () => {
    let constructions = 0
    const tag = "state-serialization-probe"
    if(!customElements.get(tag)) {
      customElements.define(tag, class extends HTMLElement {
        constructor() {
          super()
          constructions++
        }
      })
    }
    document.body.innerHTML = `<p class="authored ◆selection-marker">Before </p><${tag}>Widget</${tag}><p> After</p>`
    const editor = new DOMEditor()
    try {
      const [before, after] = Array.from(document.querySelectorAll("p"))
      document.getSelection()!.setBaseAndExtent(before.firstChild!, 0, after.firstChild!, after.textContent!.length)
      await Promise.resolve()
      const baseline = constructions
      const result = editor.getActionHandler("readAISelection")({type: "readAISelection"}) as {html: string, text: string}

      expect(result.text).toBe("Before Widget After")
      expect(result.html).toBe(`<p class="authored">Before </p><${tag}>Widget</${tag}><p> After</p>`)
      const begin = editor.getActionHandler("beginHTMLSelectionEdit")({type: "beginHTMLSelectionEdit"}) as {html: string}
      expect(begin.html).toBe(`<p class="authored">Before </p><${tag}>Widget</${tag}><p> After</p>`)
      expect(constructions).toBe(baseline)
    }
    finally {
      editor.destroy()
    }
  })

  it.each([
    '<video src="SOURCE" poster="COVER" controls=""></video>',
    '<video-widget src="SOURCE"><video poster="COVER"><source src="SOURCE"></video></video-widget>',
    '<template><template><video src="SOURCE" poster="COVER"></video></template></template>',
  ])("keeps uploaded videos and covers in a portable reload snapshot: %s", async markup => {
    const editor = new DOMEditor()
    const source = editor.createMediaURL(new Blob(["local video"], {type: "video/mp4"}))
    const cover = editor.createMediaURL(new Blob(["cover"], {type: "image/png"}))
    document.body.innerHTML = `<p>Keep<!--comment--></p>${markup.replaceAll("SOURCE", source).replaceAll("COVER", cover)}`
    const paragraph = document.querySelector("p")!
    document.getSelection()!.setPosition(paragraph.firstChild!, 2)
    let snapshot: EditorStateSnapshot
    try {
      snapshot = await editor.getActionHandler("snapshotState")({type: "snapshotState"}) as EditorStateSnapshot
      expect(document.querySelector("p")).toBe(paragraph)
    }
    finally { editor.destroy() }
    document.body.replaceChildren()
    const restored = new DOMEditor({initialState: snapshot})
    try {
      const saved = new DOMParser().parseFromString(await restored.serializeHTML(), "text/html")
      expect(saved.body.innerHTML).toBe(`<p>Keep<!--comment--></p>${markup
        .replaceAll("SOURCE", `data:video/mp4;base64,${btoa("local video")}`)
        .replaceAll("COVER", `data:image/png;base64,${btoa("cover")}`)}`)
      expect(document.getSelection()!.anchorNode).toBe(document.querySelector("p")!.firstChild)
      expect(document.getSelection()!.anchorOffset).toBe(2)
      expect(restored.toHTML(true)).toContain("blob:")
      expect(restored.toHTML(true)).not.toContain(source)
      expect(restored.toHTML(true)).not.toContain(cover)
    }
    finally { restored.destroy() }
  })

  it("captures widget-owned blob sources and rejects unreadable sources before reloading", async () => {
    document.body.innerHTML = '<video-widget src="blob:https://editor.example/widget-video"></video-widget>'
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("widget video", {headers: {"content-type": "video/webm"}}))
    const editor = new DOMEditor()
    try {
      const snapshot = await editor.getActionHandler("snapshotState")({type: "snapshotState"}) as EditorStateSnapshot
      expect(fetch).toHaveBeenCalledWith("blob:https://editor.example/widget-video")
      expect(snapshot.assets).toHaveLength(1)
      expect(await snapshot.assets![0].blob.text()).toBe("widget video")
      expect(document.querySelector("video-widget")!.getAttribute("src")).toBe("blob:https://editor.example/widget-video")
      const recovery = await editor.serializeRecoveryHTML()
      expect(recovery?.assets[0].blob).toBe(snapshot.assets![0].blob)
      expect(fetch).toHaveBeenCalledOnce()
      document.querySelector("video-widget")!.setAttribute("src", "blob:https://editor.example/unreadable")
      fetch.mockRejectedValue(new Error("File not found"))
      await expect(editor.getActionHandler("snapshotState")({type: "snapshotState"})).rejects.toThrow("File not found")
      expect(document.querySelector("video-widget")!.getAttribute("src")).toBe("blob:https://editor.example/unreadable")
    }
    finally { editor.destroy() }
  })

  it("captures current media when a source changes or nodes are added during snapshot preparation", async () => {
    const editor = new DOMEditor()
    const blob = new Blob(["old"], {type: "video/mp4"})
    const source = "blob:https://editor.example/old"
    const replacement = editor.createMediaURL(new Blob(["new"], {type: "video/mp4"}))
    document.body.innerHTML = `<video src="${source}"></video>`
    let finish!: (response: Response) => void
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(resolve => { finish = resolve }))
    try {
      const pending = editor.getActionHandler("snapshotState")({type: "snapshotState"})
      await vi.waitFor(() => expect(finish).toBeDefined())
      document.querySelector("video")!.src = replacement
      const audio = document.createElement("audio")
      audio.src = editor.createMediaURL(new Blob(["audio"], {type: "audio/mpeg"}))
      document.body.append(audio)
      finish(new Response(blob))
      const snapshot = await pending as EditorStateSnapshot
      const copy = new Y.Doc()
      try {
        Y.applyUpdate(copy, Uint8Array.from(snapshot.update))
        expect(sharedDOMBody(copy).toString()).toContain(replacement)
        expect(snapshot.assets).toEqual(expect.arrayContaining([
          expect.objectContaining({url: replacement}),
          expect.objectContaining({url: audio.src}),
        ]))
        expect(editor.toHTML(true)).not.toContain("base64")
      }
      finally { copy.destroy() }
    }
    finally { editor.destroy() }
  })

  it("reconstructs document HTML and the exact relative selection in a new editor realm", async () => {
    document.body.innerHTML = "<p>Hello <strong>world</strong></p><webwriter-demo value=\"7\"></webwriter-demo>"
    const editor = new DOMEditor()
    const text = document.querySelector("strong")!.firstChild!
    document.getSelection()!.setBaseAndExtent(text, 1, text, 4)

    const snapshot = await editor.getActionHandler("snapshotState")({type: "snapshotState"}) as EditorStateSnapshot
    editor.destroy()
    document.body.replaceChildren()

    const restored = new DOMEditor({initialState: snapshot})
    const restoredText = document.querySelector("strong")!.firstChild!
    const selection = document.getSelection()!
    expect(restored.toHTML(true)).toBe("<p>Hello <strong>world</strong></p><webwriter-demo value=\"7\"></webwriter-demo>")
    expect(selection.anchorNode).toBe(restoredText)
    expect(selection.anchorOffset).toBe(1)
    expect(selection.focusNode).toBe(restoredText)
    expect(selection.focusOffset).toBe(4)
    restored.destroy()
  })

  it("strips editor artifacts from normal serialization", async () => {
    document.body.innerHTML = '<p class="authored ◆element-selected">Hello</p><span class="◆editor-only">helper</span>'
    const editor = new DOMEditor()

    const html = await editor.getActionHandler("serializeDocument")({type: "serializeDocument"})

    expect(html).toContain('<p class="authored">Hello</p>')
    const serialized = new DOMParser().parseFromString(html as string, "text/html")
    expect(serialized.body.innerHTML).not.toContain("◆")
    expect(serialized.querySelector("[contenteditable]")).toBeNull()
    editor.destroy()
  })

  it("embeds media and scripts for offline saves and preserves restorable source URLs", async () => {
    // Keep the resource fixture inert in Happy DOM while exercising the same
    // script[src] serialization path used for executable scripts.
    document.body.innerHTML = '<img src="/photo.png"><script type="application/json" src="/app.js"></script>'
    vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
      const url = String(input)
      if(url.endsWith("app.js")) {
        return new Response("window.offline = true", {headers: {"content-type": "text/javascript"}})
      }
      return new Response(new Uint8Array([1, 2, 3]), {headers: {"content-type": "image/png"}})
    })
    const editor = new DOMEditor()

    const html = await editor.getActionHandler("serializeDocument")({
      type: "serializeDocument",
      offline: true,
    }) as string

    expect(html).toContain('data-webwriter-original-src="/photo.png"')
    expect(html).toContain('src="data:image/png;base64,AQID"')
    expect(html).toContain('data-webwriter-original-src="/app.js"')
    const embeddedScript = new DOMParser().parseFromString(html, "text/html").querySelector<HTMLScriptElement>('script[data-webwriter-original-src="/app.js"]')!
    expect(atob(embeddedScript.src.split(",")[1])).toBe("window.offline = true")
    expect(html).not.toContain('<script src="/app.js"')

    const parsed = new DOMParser().parseFromString(html, "text/html")
    restoreOriginalResourceURLs(parsed)
    expect(parsed.querySelector("img")?.getAttribute("src")).toBe("/photo.png")
    expect(parsed.querySelector('script[src="/app.js"]')?.getAttribute("src")).toBe("/app.js")
    expect(parsed.querySelector('script[src="/app.js"]')?.textContent).toBe("")
    expect(parsed.querySelector("[data-webwriter-original-src]")).toBeNull()
    editor.destroy()
  })

  it("reads document context and sanitizes an approved whole-document replacement", () => {
    document.body.innerHTML = "<h1>Before</h1><p>Keep me informed</p>"
    const editor = new DOMEditor()

    const context = editor.getActionHandler("readAIDocument")({type: "readAIDocument"})
    expect(context).toHaveProperty("html", expect.stringContaining('<h1 id="before">Before</h1>'))
    expect(context).not.toHaveProperty("text")

    const result = editor.getActionHandler("replaceAIDocument")({
      type: "replaceAIDocument",
      html: '<style>body{display:none}</style><link rel="stylesheet"><main style="color: red"><dialog open><hgroup><h1 onclick="steal()">After</h1></hgroup></dialog><a href="javascript:steal()">Link</a><script>steal()</script></main>',
    }) as {status: string, removedUnsafeItems: number}

    expect(result.status).toBe("applied")
    expect(result.removedUnsafeItems).toBeGreaterThan(0)
    expect(editor.toHTML(true)).toBe('<h1 id="after">After</h1><a>Link</a>')
    editor.destroy()
  })

  it("keeps a proposed document inert until it is sanitized", () => {
    document.body.innerHTML = "<p>Before</p>"
    const editor = new DOMEditor()
    try {
      const prepare = vi.spyOn(editor, "prepareHTMLFragment")
      editor.getActionHandler("replaceAIDocument")({
        type: "replaceAIDocument",
        html: "<p>After</p><object><img src=\"https://example.com/tracker.png\"></object>",
      })
      // A document without a browsing context neither upgrades widgets nor loads resources.
      expect(prepare.mock.calls[0][0].ownerDocument.defaultView).toBeNull()
      expect(editor.toHTML(true)).toBe("<p>After</p>")
    }
    finally { editor.destroy() }
  })

  it("reads and safely replaces the current selection", () => {
    document.body.innerHTML = "<p>Hello world</p>"
    const editor = new DOMEditor()
    const text = document.querySelector("p")!.firstChild!
    document.getSelection()!.setBaseAndExtent(text, 6, text, 11)

    const context = editor.getActionHandler("readAISelection")({type: "readAISelection"}) as {text: string, html: string}
    expect(context).toMatchObject({text: "world", html: "world"})

    editor.getActionHandler("replaceAISelection")({
      type: "replaceAISelection",
      html: '<strong onmouseover="steal()">WebWriter</strong>',
    })
    expect(editor.toHTML(true)).toBe("<p>Hello <strong>WebWriter</strong></p>")
    editor.destroy()
  })

  it("leaves the native caret unchanged when opening and closing clean HTML", () => {
    document.body.innerHTML = "<p>Hello <b>world</b></p>"
    const editor = new DOMEditor()
    const text = document.querySelector("b")!.firstChild!
    const selection = document.getSelection()!
    selection.setPosition(text, 2)
    editor.getActionHandler("beginHTMLSelectionEdit")({type: "beginHTMLSelectionEdit"})
    expect(selection.isCollapsed).toBe(true)
    expect(selection.anchorNode).toBe(text)
    expect(selection.anchorOffset).toBe(2)
    expect((presentationStateElements(document, "style-target-hovered")[0] ?? null)).toBeNull()
    expect(selection.isCollapsed).toBe(true)
    editor.getActionHandler("discardHTMLSelectionEdit")({type: "discardHTMLSelectionEdit"})
    expect(selection.anchorNode).toBe(text)
    expect(selection.anchorOffset).toBe(2)
    expect(selection.isCollapsed).toBe(true)
    expect((presentationStateElements(document, "style-target-hovered")[0] ?? null)).toBeNull()
    editor.destroy()
  })

  it.each(["<p><b>Text</b></p>", "<unknown-widget><!--keep--><span>Text</span></unknown-widget>", '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" /></svg>'])("reads HTML without adding hover markers or changing the selection: %s", html => {
    document.body.innerHTML = html + "<p>Other</p>"
    const editor = new DOMEditor()
    const expected = document.body.firstElementChild!.outerHTML
    const selection = document.getSelection()!
    selection.setPosition(document.body, 0)
    const target = document.body.firstElementChild!
    const before = editor.toHTML(true)
    for(let i = 0; i < 3; i++) {
      expect(editor.features.state.actions.beginHTMLSelectionEdit({type: "beginHTMLSelectionEdit", path: [0]})).toEqual({html: expected})
    }
    expect((presentationStateElements(document, "style-target-hovered", "element-hovered")[0] ?? null)).toBeNull()
    expect(document.body.firstElementChild).toBe(target)
    expect(editor.toHTML(true)).toBe(before)
    expect(selection.anchorNode).toBe(document.body)
    expect(selection.anchorOffset).toBe(0)
    expect(selection.isCollapsed).toBe(true)
    editor.features.state.actions.discardHTMLSelectionEdit({type: "discardHTMLSelectionEdit"})
    editor.destroy()
  })

  it("uses the element outside nested mark-drawer wrappers as a collapsed selection's HTML root", () => {
    document.body.innerHTML = '<p class="authored ◆element-selected">Hello <b><i>world</i></b></p>'
    const editor = new DOMEditor()
    const text = document.querySelector("i")!.firstChild!
    document.getSelection()!.setBaseAndExtent(text, 2, text, 2)

    const result = editor.getActionHandler("beginHTMLSelectionEdit")({
      type: "beginHTMLSelectionEdit",
    }) as {html: string}

    expect(result.html).toBe('<p class="authored">Hello <b><i>world</i></b></p>')
    expect(result.html).not.toContain("◆")
    editor.getActionHandler("discardHTMLSelectionEdit")({type: "discardHTMLSelectionEdit"})
    editor.destroy()
  })

  it.each([...markNames, "strong", "em"])("never uses %s as the saved-path HTML root", tag => {
    document.body.replaceChildren()
    const paragraph = document.createElement("p")
    const mark = document.createElement(tag)
    mark.textContent = "Selected"
    paragraph.append(mark)
    document.body.append(paragraph)
    const editor = new DOMEditor()
    document.getSelection()!.setPosition(document.body, 0)

    const result = editor.getActionHandler("beginHTMLSelectionEdit")({
      type: "beginHTMLSelectionEdit",
      path: [0, 0],
    }) as {html: string}

    expect(result.html, tag).toBe(`<p><${tag}>Selected</${tag}></p>`)
    editor.getActionHandler("discardHTMLSelectionEdit")({type: "discardHTMLSelectionEdit"})
    editor.destroy()
  })

  it("uses a capture-selected widget as the HTML root despite a stale native caret", () => {
    document.body.innerHTML = '<p></p><figure><ww-graph nodes="3"></ww-graph></figure>'
    const editor = new DOMEditor()
    const widget = document.querySelector("ww-graph")!
    // Focus inside a widget captures it while the native caret stays behind.
    document.getSelection()!.setPosition(document.querySelector("p")!, 0)
    editor.features.selection.captureElement(widget, {preserveNativeSelection: true})
    expect(editor.features.selection.captureSelectedElement).toBe(widget)

    const result = editor.getActionHandler("beginHTMLSelectionEdit")({
      type: "beginHTMLSelectionEdit",
      path: [0],
    }) as {html: string}

    expect(result.html).toBe('<ww-graph nodes="3"></ww-graph>')
    expect(result.html).not.toContain("◆")
    editor.getActionHandler("setHTMLSelectionEditPending")({type: "setHTMLSelectionEditPending", pending: true})
    editor.getActionHandler("applyHTMLSelectionEdit")({
      type: "applyHTMLSelectionEdit",
      html: '<ww-graph nodes="4"></ww-graph>',
    })
    expect(editor.toHTML(true)).toBe('<p></p><figure id="figure"><ww-graph nodes="4"></ww-graph></figure>')
    editor.destroy()
  })

  it("uses a selected figure as the HTML root although the native caret stays inside it", () => {
    document.body.innerHTML = "<p>Before</p><figure><h2>Title</h2><p>Body</p></figure>"
    const editor = new DOMEditor()
    const figure = document.querySelector("figure")!
    document.getSelection()!.setPosition(figure.querySelector("p")!.firstChild!, 2)
    expect(editor.features.selection.selectSectionElement(figure)).toBe(true)

    const result = editor.getActionHandler("beginHTMLSelectionEdit")({
      type: "beginHTMLSelectionEdit",
    }) as {html: string}

    expect(result.html).toBe('<figure id="figure"><h2 id="title">Title</h2><p>Body</p></figure>')
    editor.getActionHandler("discardHTMLSelectionEdit")({type: "discardHTMLSelectionEdit"})
    editor.destroy()
  })

  it("uses the host selection path when focus leaves only an empty body selection", () => {
    document.body.innerHTML = "<p>First</p><figure id=\"figure\"><p>Selected</p></figure>"
    const editor = new DOMEditor()
    document.getSelection()!.setPosition(document.body, 0)

    const result = editor.getActionHandler("beginHTMLSelectionEdit")({
      type: "beginHTMLSelectionEdit",
      path: [1],
    }) as {html: string}

    expect(result.html).toBe("<figure id=\"figure\"><p>Selected</p></figure>")
    editor.getActionHandler("discardHTMLSelectionEdit")({type: "discardHTMLSelectionEdit"})
    editor.destroy()
  })

  it("rejects unsafe HTML before changing the pending selection and allows a corrected retry", () => {
    document.body.innerHTML = "<p>Before</p>"
    const editor = new DOMEditor()
    const paragraph = document.querySelector("p")!
    document.getSelection()!.setPosition(paragraph.firstChild!, 3)
    const begin = editor.getActionHandler("beginHTMLSelectionEdit")({
      type: "beginHTMLSelectionEdit",
    }) as {html: string}
    expect(begin.html).toBe("<p>Before</p>")

    editor.getActionHandler("setHTMLSelectionEditPending")({
      type: "setHTMLSelectionEditPending",
      pending: true,
    })

    expect(editor.features.state.isHTMLSelectionEditPending).toBe(true)
    expect(editor.isEditingLocked).toBe(true)
    expect(hasPresentationState(paragraph, "html-source-pending")).toBe(true)
    expect(editor.toHTML(true)).toBe("<p>Before</p>")
    const beforeInput = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText"})
    paragraph.dispatchEvent(beforeInput)
    expect(beforeInput.defaultPrevented).toBe(true)
    let failure: CustomEvent | undefined
    window.addEventListener(executeFailureEvent, event => failure = event as CustomEvent, {once: true})
    window.dispatchEvent(new MessageEvent("message", {
      data: {
        type: "undo",
        requestId: "html-pending-undo",
        bridgeNonce: editor.trustedScriptNonce,
      },
    }))
    expect(failure?.detail.error.message).toContain("Apply or discard")

    expect(() => editor.getActionHandler("applyHTMLSelectionEdit")({
      type: "applyHTMLSelectionEdit",
      html: '<section style="color: red" onclick="evil()"><p>After</p><style>body{display:none}</style><script>while(true){}</script></section>',
    })).toThrow("The document has not been changed")
    expect(editor.toHTML(true)).toBe("<p>Before</p>")
    expect(editor.features.state.isHTMLSelectionEditPending).toBe(true)
    expect(editor.isEditingLocked).toBe(true)
    const result = editor.getActionHandler("applyHTMLSelectionEdit")({
      type: "applyHTMLSelectionEdit",
      html: '<section style="color: red"><p>After</p></section>',
    }) as {status: string, removedUnsafeItems: number}

    expect(result.status).toBe("applied")
    expect(result.removedUnsafeItems).toBe(0)
    expect(editor.toHTML(true)).toBe("<p>After</p>")
    expect((presentationStateElements(document, "html-source-pending")[0] ?? null)).toBeNull()
    expect(editor.isEditingLocked).toBe(false)
    editor.destroy()
  })

  it("preserves a cropped captioned figure, HTTPS embed and unfamiliar authored content during a source edit", async () => {
    const html = '<figure id="photo" style="float:left"><picture><img src="https://example.test/photo.png" style="object-view-box:inset(0% 0% 0% 15%)"></picture><figcaption>Before</figcaption><!--keep--></figure><iframe src="https://example.test/lesson" sandbox="allow-scripts"></iframe><custom-lesson arbitrary="keep"><section><p>Widget content</p></section></custom-lesson>'
    await withAIEditor(html + '<blockquote>Unrelated</blockquote>', editor => {
      editor.features.selection.disable()
      const blockquote = document.querySelector("blockquote")!
      const range = document.createRange()
      range.setStart(document.body, 0)
      range.setEndBefore(blockquote)
      document.getSelection()!.removeAllRanges()
      document.getSelection()!.addRange(range)
      editor.doc.syncFromDOM()
      editor.doc.stopCapturing()
      const state = editor.features.state.actions
      state.beginHTMLSelectionEdit({type: "beginHTMLSelectionEdit"})
      state.setHTMLSelectionEditPending({type: "setHTMLSelectionEditPending", pending: true})
      expect(state.applyHTMLSelectionEdit({type: "applyHTMLSelectionEdit", html: html.replace("Before", "After")})).toMatchObject({status: "applied", removedUnsafeItems: 0})
      expect(editor.toHTML(true)).toBe(html.replace("Before", "After") + '<blockquote>Unrelated</blockquote>')
      expect(document.querySelector("blockquote")).toBe(blockquote)
      expect(editor.doc.body.toString()).not.toContain("◆")
      editor.doc.undo()
      expect(editor.toHTML(true)).toBe(html + '<blockquote>Unrelated</blockquote>')
      editor.doc.redo()
      expect(document.querySelector("figcaption")!.textContent).toBe("After")
      expect(document.querySelectorAll("img, iframe")).toHaveLength(2)
    })
  })

  it.each(['<iframe srcdoc="<p>Embedded</p>"></iframe>', '<iframe src="http://example.test/lesson"></iframe>'])("keeps the original document when a source replacement contains an unsupported website: %s", async html => {
    await withAIEditor('<p>Keep</p>', editor => {
      const state = editor.features.state.actions
      document.getSelection()!.setPosition(document.querySelector("p")!.firstChild!, 1)
      state.beginHTMLSelectionEdit({type: "beginHTMLSelectionEdit"})
      state.setHTMLSelectionEditPending({type: "setHTMLSelectionEditPending", pending: true})
      expect(() => state.applyHTMLSelectionEdit({type: "applyHTMLSelectionEdit", html})).toThrow("unsupported website sources")
      expect(editor.toHTML(true)).toBe('<p>Keep</p>')
      state.discardHTMLSelectionEdit({type: "discardHTMLSelectionEdit"})
      expect(editor.isEditingLocked).toBe(false)
      expect(editor.toHTML(true)).not.toContain("◆")
    })
  })

  it("discards a pending HTML selection change without touching the document", () => {
    document.body.innerHTML = "<p>Keep</p>"
    const editor = new DOMEditor()
    document.getSelection()!.setPosition(document.querySelector("p")!.firstChild!, 2)
    editor.getActionHandler("beginHTMLSelectionEdit")({type: "beginHTMLSelectionEdit"})
    editor.getActionHandler("setHTMLSelectionEditPending")({
      type: "setHTMLSelectionEditPending",
      pending: true,
    })

    const result = editor.getActionHandler("discardHTMLSelectionEdit")({
      type: "discardHTMLSelectionEdit",
    }) as {status: string}

    expect(result.status).toBe("discarded")
    expect(editor.toHTML(true)).toBe("<p>Keep</p>")
    expect(editor.features.state.isHTMLSelectionEditPending).toBe(false)
    expect(editor.isEditingLocked).toBe(false)
    editor.destroy()
  })

  it("rejects applying a pending edit after the selected node is replaced", () => {
    document.body.innerHTML = "<p>Keep</p><blockquote>Elsewhere</blockquote>"
    const editor = new DOMEditor()
    const paragraph = document.querySelector("p")!
    document.getSelection()!.setPosition(paragraph.firstChild!, 2)
    editor.getActionHandler("beginHTMLSelectionEdit")({type: "beginHTMLSelectionEdit"})
    editor.getActionHandler("setHTMLSelectionEditPending")({
      type: "setHTMLSelectionEditPending",
      pending: true,
    })

    paragraph.replaceWith(document.createElement("p"))
    const apply = () => editor.getActionHandler("applyHTMLSelectionEdit")({
      type: "applyHTMLSelectionEdit",
      html: "<p>Changed</p>",
    })

    expect(apply).toThrow("The selected content changed before the HTML could be applied")
    expect(editor.toHTML(true)).toBe("<p></p><blockquote>Elsewhere</blockquote>")
    expect(editor.features.state.isHTMLSelectionEditPending).toBe(true)
    expect(editor.isEditingLocked).toBe(true)
    editor.getActionHandler("discardHTMLSelectionEdit")({type: "discardHTMLSelectionEdit"})
    expect(editor.isEditingLocked).toBe(false)
    editor.destroy()
  })

  it("allows unrelated edits while a pending HTML selection waits", () => {
    document.body.innerHTML = "<p>Keep</p><blockquote>Elsewhere</blockquote>"
    const editor = new DOMEditor()
    const paragraph = document.querySelector("p")!
    document.getSelection()!.setPosition(paragraph.firstChild!, 2)
    editor.getActionHandler("beginHTMLSelectionEdit")({type: "beginHTMLSelectionEdit"})
    editor.getActionHandler("setHTMLSelectionEditPending")({
      type: "setHTMLSelectionEditPending",
      pending: true,
    })
    document.querySelector("blockquote")!.textContent = "Updated"

    const result = editor.getActionHandler("applyHTMLSelectionEdit")({
      type: "applyHTMLSelectionEdit",
      html: "<p>Changed</p>",
    }) as {status: string}

    expect(result.status).toBe("applied")
    expect(editor.toHTML(true)).toBe("<p>Changed</p><blockquote>Updated</blockquote>")
    editor.destroy()
  })

  it("shows a read-only in-document AI preview and restores the document when rejected", () => {
    document.body.innerHTML = "<p>Before</p>"
    const editor = new DOMEditor()

    const preview = editor.getActionHandler("previewAIDocument")({
      type: "previewAIDocument",
      editId: "edit-reject",
      summary: "Replace the paragraph",
      html: '<p onclick="unsafe()">After</p>',
    }) as {status: string, removedUnsafeItems: number}

    expect(preview.status).toBe("previewing")
    expect(preview.removedUnsafeItems).toBeGreaterThan(0)
    expect(editor.toHTML(true)).toBe("<p>After</p>")
    expect(editor.doc.body.toString()).toContain("Before")
    expect(editor.doc.body.toString()).not.toContain("After")
    const slot = Array.from(editor.appendix.children)
      .find(element => element.localName === "slot" && !element.hasAttribute("name")) as HTMLSlotElement
    expect(document.body.inert).toBe(false)
    expect(slot.inert).toBe(true)
    expect(document.body.contentEditable).toBe("inherit")
    expect(document.querySelector(".◆ai-review-toolbar")).toBeNull()
    expect(editor.appendix.querySelector(".◆ai-review-toolbar")?.textContent).toContain("Replace the paragraph")
    expect((presentationStateElements(document, "ai-preview-change")[0] ?? null)).not.toBeNull()
    const beforeInput = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText", data: "x"})
    const paragraph = document.querySelector("p")!
    Object.defineProperty(beforeInput, "composedPath", {
      value: () => [paragraph, slot, editor.appendix, document.body, document.documentElement, document, window],
    })
    paragraph.dispatchEvent(beforeInput)
    expect(beforeInput.defaultPrevented).toBe(true)
    const toolbarPointer = new PointerEvent("pointerdown", {bubbles: true, cancelable: true})
    editor.appendix.querySelector(".◆ai-review-toolbar")!.dispatchEvent(toolbarPointer)
    expect(toolbarPointer.defaultPrevented).toBe(false)
    const toolbarKey = new KeyboardEvent("keydown", {key: "Enter", bubbles: true, composed: true, cancelable: true})
    editor.appendix.querySelector('.◆ai-review-toolbar button[data-action="reject"]')!.dispatchEvent(toolbarKey)
    expect(toolbarKey.defaultPrevented).toBe(false)
    const reviewChoice = vi.fn((event: Event) => event.preventDefault())
    window.addEventListener(aiEditReviewEvent, reviewChoice, {once: true})
    editor.appendix.querySelector<HTMLButtonElement>('.◆ai-review-toolbar button[data-action="revise"]')!.click()
    expect(reviewChoice).toHaveBeenCalledWith(expect.objectContaining({
      detail: {editId: "edit-reject", action: "revise"},
    }))
    expect(editor.isEditingLocked).toBe(true)
    expect(editor.toHTML(true)).not.toContain("ai-review-toolbar")
    window.addEventListener(aiEditReviewEvent, reviewChoice, {once: true})
    editor.appendix.querySelector<HTMLButtonElement>('.◆ai-review-toolbar button[data-action="reject"]')!.click()
    expect(reviewChoice).toHaveBeenCalledWith(expect.objectContaining({
      detail: {editId: "edit-reject", action: "reject"},
    }))

    editor.getActionHandler("rejectAIEdit")({type: "rejectAIEdit", editId: "edit-reject"})

    expect(editor.toHTML(true)).toBe("<p>Before</p>")
    expect(document.body.inert).toBe(false)
    expect(slot.inert).toBe(false)
    expect(document.body.contentEditable).toBe("inherit")
    expect(editor.appendix.querySelector(".◆ai-review-toolbar")).toBeNull()
    editor.destroy()
  })

  it("authenticates the fallback AI review message to the host", () => {
    document.body.innerHTML = "<p>Before</p>"
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    const editor = new DOMEditor({
      bridgeNonce: "0123456789abcdef",
      bridgeOrigin: "https://editor-host.example",
    })
    postMessage.mockClear()
    editor.getActionHandler("previewAIDocument")({
      type: "previewAIDocument",
      editId: "edit-fallback",
      summary: "Replace the paragraph",
      html: "<p>After</p>",
    })

    editor.appendix.querySelector<HTMLButtonElement>('.◆ai-review-toolbar button[data-action="accept"]')!.click()

    expect(postMessage).toHaveBeenCalledWith({
      type: aiEditReviewEvent,
      detail: {editId: "edit-fallback", action: "accept"},
      bridgeNonce: "0123456789abcdef",
    }, "https://editor-host.example")
    editor.getActionHandler("rejectAIEdit")({type: "rejectAIEdit", editId: "edit-fallback"})
    editor.destroy()
  })

  it("accepts, undoes, and redoes an AI preview without removing later edits", async () => {
    document.body.innerHTML = "<p>Before</p>"
    const editor = new DOMEditor()

    editor.getActionHandler("previewAIDocument")({
      type: "previewAIDocument",
      editId: "edit-accept",
      summary: "Replace the paragraph",
      html: "<main><p>After</p></main>",
    })
    editor.getActionHandler("acceptAIEdit")({type: "acceptAIEdit", editId: "edit-accept"})

    expect(editor.toHTML(true)).toBe("<p>After</p>")
    expect((presentationStateElements(document, "ai-preview-change")[0] ?? null)).toBeNull()
    expect(presentationStateElements(document, "ai-edit-1")).toHaveLength(1)

    const blockquote = document.createElement("blockquote")
    blockquote.textContent = "Later local edit"
    document.body.append(blockquote)
    await new Promise<void>(resolve => queueMicrotask(resolve))

    const undone = editor.getActionHandler("undoAIEdit")({
      type: "undoAIEdit",
      editId: "edit-accept",
    }) as {status: string}

    expect(undone.status).toBe("undone")
    expect(editor.toHTML(true)).toContain("<p>Before</p>")
    expect(editor.toHTML(true)).toContain("<blockquote>Later local edit</blockquote>")

    const remote = new Y.XmlElement("p")
    remote.insert(0, [new Y.XmlText("Later remote edit")])
    editor.doc.doc.transact(() => editor.doc.body.insert(0, [remote]), "remote-client")
    const redo = () => editor.getActionHandler("redoAIEdit")({type: "redoAIEdit", editId: "edit-accept"})
    expect(redo()).toEqual({status: "redone"})
    expect(editor.toHTML(true)).toBe("<p>Later remote edit</p><p>After</p><blockquote>Later local edit</blockquote>")
    expect(editor.getActionHandler("gotoAIEdit")({type: "gotoAIEdit", editId: "edit-accept"})).toEqual({status: "located"})
    expect(redo()).toEqual({status: "unavailable"})
    expect(editor.getActionHandler("undoAIEdit")({type: "undoAIEdit", editId: "edit-accept"})).toEqual({status: "undone"})
    expect(redo()).toEqual({status: "redone"})
    editor.destroy()
  })

  it("cleans up when accepting a preview with a duplicate captured change id fails", async () => {
    document.body.innerHTML = "<p>Before</p>"
    const editor = new DOMEditor()
    const previewAction = editor.getActionHandler("previewAIDocument")
    const acceptAction = editor.getActionHandler("acceptAIEdit")

    previewAction({type: "previewAIDocument", editId: "duplicate", summary: "First", html: "<p>First</p>"})
    acceptAction({type: "acceptAIEdit", editId: "duplicate"})

    previewAction({type: "previewAIDocument", editId: "duplicate", summary: "Second", html: "<p>Second</p>"})
    expect(() => acceptAction({type: "acceptAIEdit", editId: "duplicate"})).toThrow("already exists")
    expect(document.body.textContent).toBe("First")

    document.querySelector("p")!.textContent = "After failed preview"
    await new Promise<void>(resolve => queueMicrotask(resolve))
    await new Promise<void>(resolve => queueMicrotask(resolve))
    expect(editor.doc.body.toString()).toContain("After failed preview")
    editor.destroy()
  })
})

describe("AI document operations preserve authored layout DOM", () => {
  it.each(["before", "after"] as const)("previews and exports a Board with its title operation %s the body rewrite", async order => {
    await withAIEditor("<p></p>", async editor => {
      const state = editor.features.state.actions
      const original = state.readAIDocument({type: "readAIDocument", includeHead: true})
      if(!("head" in original) || !original.head) throw new Error("Missing requested document head")
      const {target, head} = original
      const title = "Haiku & Seasons <Archive>"
      const html = '<section class="ww-board-column"><h2>Spring</h2><article class="ww-board-card"><p>Petals fall softly</p></article></section>'
      const operations: AIChangeOperation[] = [
        {type: "set_document_title", target, text: title},
        {type: "replace_document", target, layout: "board", html},
      ]
      if(order === "after") operations.reverse()
      expect(state.checkAIOperations({type: "checkAIOperations", operations})).toMatchObject({status: "checked"})
      const preview = (editId: string) => state.previewAIOperations({type: "previewAIOperations", editId, summary: "Create a Haiku Board", operations})
      expect(preview("discard")).toMatchObject({status: "previewing"})
      expect(editor.features.head.title).toBe(title)
      expect(documentLayoutMode()).toBe("board")
      state.rejectAIEdit({type: "rejectAIEdit", editId: "discard"})
      expect(editor.features.head.title).toBe(head.title)
      expect(documentLayoutMode()).toBe("document")
      preview("keep")
      state.acceptAIEdit({type: "acceptAIEdit", editId: "keep"})
      const exported = new DOMParser().parseFromString(await editor.serializeHTML(), "text/html")
      expect(exported.head.querySelector("title")?.textContent).toBe(title)
      expect(state.undoAIEdit({type: "undoAIEdit", editId: "keep"})).toMatchObject({status: "undone"})
      expect(editor.features.head.title).toBe(head.title)
      expect(documentLayoutMode()).toBe("document")
    })
  })

  it("previews metadata-only changes and validates their title and target", async () => {
    await withAIEditor("<p>Keep this body</p>", editor => {
      const state = editor.features.state.actions
      const {target} = state.readAIDocument({type: "readAIDocument"})
      const paragraph = aiElementTarget(editor, "p")
      const title = editor.features.head.title
      const preview = (text: string, id = target) => state.previewAIOperations({
        type: "previewAIOperations", editId: "title", summary: "Name the document",
        operations: [{type: "set_document_title", target: id, text}],
      })
      expect(() => preview(" ")).toThrow("nonblank")
      expect(() => preview("a".repeat(301))).toThrow("300 characters")
      expect(() => preview("New title", paragraph)).toThrow("BODY target")
      expect(preview("New title")).toMatchObject({status: "previewing"})
      expect(editor.features.head.title).toBe("New title")
      expect(document.body.innerHTML).toBe("<p>Keep this body</p>")
      state.rejectAIEdit({type: "rejectAIEdit", editId: "title"})
      expect(editor.features.head.title).toBe(title)
      editor.features.head.actions.setDocumentHeadField({type: "setDocumentHeadField", field: "title", value: "Author's title"})
      expect(() => preview("New title")).toThrow("document title changed")
      editor.features.head.actions.setDocumentHeadField({type: "setDocumentHeadField", field: "title", value: title})
    })
  })
  it.each([
    {layout: "board", selector: "section.ww-board-column > article.ww-board-card", html: '<section class="ww-board-column"><h2>One</h2><article class="ww-board-card"><p>First</p></article></section><section class="ww-board-column"><h2>Two</h2><article class="ww-board-card"><p>Second</p></article></section>'},
    {layout: "canvas", selector: "body > p", html: '<p style="left:40px;top:40px;width:200px">First</p><p style="left:300px;top:40px;width:200px">Second</p>'},
    {layout: "slides", selector: ".ww-slides-viewport > .ww-slide", html: '<div class="ww-slides-viewport"><section class="ww-slide"><p style="left:40px;top:40px;width:200px">First</p></section><section class="ww-slide"><p style="left:40px;top:40px;width:200px">Second</p></section></div>'},
  ] as const)("previews and exports a new native $layout atomically", async ({layout, selector, html}) => {
    await withAIEditor("<p></p>", async editor => {
      document.body.classList.add("authored-class")
      const state = editor.features.state.actions
      const {target} = state.readAIDocument({type: "readAIDocument"})
      const operations: AIChangeOperation[] = [{type: "replace_document", target, layout, html}]
      const check = () => state.checkAIOperations({type: "checkAIOperations", operations})
      const preview = (editId: string) => state.previewAIOperations({type: "previewAIOperations", editId, summary: "Create", operations})
      expect(check()).toMatchObject({status: "checked"})
      expect(documentLayoutMode()).toBe("document")
      expect(preview("discard")).toMatchObject({status: "previewing"})
      expect(documentLayoutMode()).toBe(layout)
      expect(document.querySelectorAll(selector)).toHaveLength(2)
      if(layout === "slides") expect(document.querySelectorAll(".ww-slides-navigation > a")).toHaveLength(2)
      expect(state.rejectAIEdit({type: "rejectAIEdit", editId: "discard"})).toMatchObject({status: "rejected"})
      expect(documentLayoutMode()).toBe("document")
      expect(preview("keep")).toMatchObject({status: "previewing"})
      state.acceptAIEdit({type: "acceptAIEdit", editId: "keep"})
      const result = await editor.serializeHTML()
      const saved = new DOMParser().parseFromString(result, "text/html")
      expect(documentLayoutMode(saved.body)).toBe(layout)
      expect(saved.body.classList.contains("authored-class")).toBe(true)
      expect(saved.querySelectorAll(selector)).toHaveLength(2)
      expect(saved.head.querySelector(`link[data-webwriter-layout-stylesheet="${layout}"]`)?.getAttribute("href")).toContain(`/dist/${layout}.css`)
      expect(state.undoAIEdit({type: "undoAIEdit", editId: "keep"})).toMatchObject({status: "undone"})
      expect(documentLayoutMode()).toBe("document")
      expect(document.body.classList.contains("authored-class")).toBe(true)
    })
  })

  it("builds a navigable Slides deck from per-slide contents and keeps it through save and undo", async () => {
    await withAIEditor("<p></p>", async editor => {
      const state = editor.features.state.actions
      const {target} = state.readAIDocument({type: "readAIDocument"})
      const operations: AIChangeOperation[] = [{type: "replace_document", target, layout: "slides", slides: [
        '<h2 style="left:64px;top:64px;width:900px">First</h2><p style="left:64px;top:160px;width:900px">Alpha</p>',
        '<h2 style="left:64px;top:64px;width:900px">Second</h2><p style="left:64px;top:160px;width:900px">Beta</p>',
        '<h2 style="left:64px;top:64px;width:900px">Third</h2><p style="left:64px;top:160px;width:900px">Gamma</p>',
      ]}]
      expect(state.checkAIOperations({type: "checkAIOperations", operations})).toMatchObject({status: "checked"})
      expect(state.previewAIOperations({type: "previewAIOperations", editId: "slides-array", summary: "Create slides", operations})).toMatchObject({status: "previewing"})
      const slides = Array.from(document.querySelectorAll<HTMLElement>(".ww-slides-viewport > section.ww-slide"))
      const links = Array.from(document.querySelectorAll<HTMLAnchorElement>(".ww-slides-navigation > a"))
      expect(slides.map(slide => slide.querySelector("h2")?.textContent)).toEqual(["First", "Second", "Third"])
      expect(links.map(link => link.getAttribute("href"))).toEqual(slides.map(slide => `#${slide.id}`))
      state.acceptAIEdit({type: "acceptAIEdit", editId: "slides-array"})
      const saved = new DOMParser().parseFromString(await editor.serializeHTML(), "text/html")
      expect(saved.querySelectorAll(".ww-slides-viewport > section.ww-slide")).toHaveLength(3)
      expect(saved.querySelectorAll(".ww-slides-navigation > a")).toHaveLength(3)
      expect(state.undoAIEdit({type: "undoAIEdit", editId: "slides-array"})).toMatchObject({status: "undone"})
      expect(documentLayoutMode()).toBe("document")
    })
  })

  it("reports parse errors in an individual structured slide before changing the document", async () => {
    await withAIEditor("<p></p>", editor => {
      const state = editor.features.state.actions
      const {target} = state.readAIDocument({type: "readAIDocument"})
      const original = editor.toHTML(true)
      expect(() => state.checkAIOperations({type: "checkAIOperations", operations: [{
        type: "replace_document", target, layout: "slides", slides: [
          '<h2 style="left:64px;top:64px">Valid</h2>',
          '<p style="left:64px;top:64px" style="left:80px">Duplicate</p>',
        ],
      }]})).toThrow(/duplicate-attribute/)
      expect(editor.toHTML(true)).toBe(original)
      expect(documentLayoutMode()).toBe("document")
    })
  })

  it("rejects malformed or overlapping generated native layouts before mutating the document", async () => {
    await withAIEditor("<p></p>", editor => {
      const state = editor.features.state.actions
      const {target} = state.readAIDocument({type: "readAIDocument"})
      const check = (layout: "board" | "canvas" | "slides", html: string) => state.checkAIOperations({
        type: "checkAIOperations", operations: [{type: "replace_document", target, layout, html}],
      })
      expect(() => check("board", "<h2>Title</h2><p>No columns</p>")).toThrow(/layout/)
      expect(() => check("board", '<section class="ww-board-column"><h2>Title</h2><p>No cards</p></section>')).toThrow(/layout/)
      expect(() => check("canvas", "<p>No coordinates</p>")).toThrow(/left and top/)
      expect(() => check("canvas", '<p style="left:40px;top:40px;width:200px;height:80px">One</p><p style="left:50px;top:40px;width:200px;height:80px">Two</p>')).toThrow(/overlap/)
      expect(() => check("slides", '<div class="ww-slides-viewport"><section class="ww-slide"><p style="left:1300px;top:40px">Off slide</p></section></div>')).toThrow(/within the slide/)
      expect(documentLayoutMode()).toBe("document")
    })
  })

  it("refuses layout tables and screen-sized items in an existing Slides document, but keeps items an edit leaves as they are", async () => {
    await withAIEditor('<div class="ww-slides-viewport"><section class="ww-slide"><h2 style="left:var(--ww-page-gutter, 1.25rem);top:1.25rem">Moon</h2><p style="left:64px;top:200px;width:600px">Old</p></section></div>', editor => {
      const state = editor.features.state.actions
      const check = (operations: AIChangeOperation[]) => state.checkAIOperations({type: "checkAIOperations", operations})
      const slide = aiElementTarget(editor, "section"), paragraph = aiElementTarget(editor, "section > p")
      expect(() => check([{type: "insert_html", target: slide, position: "append", html: '<table style="left:64px;top:300px"><tr><td><h3>Cheetah</h3></td><td><h3>Owl</h3></td></tr></table>'}])).toThrow(/arranges content/)
      expect(() => check([{type: "replace_html", target: paragraph, html: '<p style="left:64px;top:200px;width:600px;height:100vh">New</p>'}])).toThrow(/sized by the screen/)
      expect(() => check([{type: "replace_html", target: paragraph, html: '<p style="left:5%;top:200px">New</p>'}])).toThrow(/left and top/)
      // The heading keeps the place the editor measured for it, even where an unchanged item shares it.
      const heading = document.querySelector("section > h2")!.outerHTML
      expect(check([{type: "replace_html", target: slide, html: `<section class="ww-slide">${heading}<p style="left:0px;top:0px;width:600px">New</p></section>`}]))
        .toMatchObject({status: "checked"})
    }, "ww-slides")
  })

  it("flattens grid and flex wrappers and still supports nested moves", async () => {
    await withAIEditor('<p>Existing</p><blockquote><p>Nested</p></blockquote>', editor => {
      const nested = aiElementTarget(editor, "blockquote")
      const existing = aiElementTarget(editor, "body > p")
      const operations: AIChangeOperation[] = [
        {type: "insert_html", target: nested, position: "append", html: '<section style="display:grid"><p>Grid</p></section><div style="display:flex"><p>Flex</p></div>'},
        {type: "move", target: existing, destination: nested, position: "append"},
      ]
      const preview = {type: "previewAIOperations", editId: "nested", summary: "Arrange content", operations} as const
      expect(() => editor.getActionHandler("checkAIOperations")({type: "checkAIOperations", operations})).toThrow(/generic section/)
      expect(() => editor.getActionHandler("previewAIOperations")({...preview, rejectGenericSections: true})).toThrow(/generic section/)
      expect(document.querySelector("blockquote")?.innerHTML).toBe("<p>Nested</p>")
      editor.getActionHandler("previewAIOperations")(preview)
      expect(document.querySelector("blockquote")?.innerHTML).toBe("<p>Nested</p><p>Grid</p><p>Flex</p><p>Existing</p>")
    })
  })

  it.each(["insert_layout", "set_layout"] as const)("rejects the removed AI %s operation", async type => {
    await withAIEditor("<p>Existing</p>", editor => {
      const target = aiElementTarget(editor, "p")
      const operation = (type === "insert_layout"
        ? {type, target, position: "after", preset: "two-columns"}
        : {type, target, preset: "two-columns"}) as unknown as AIChangeOperation
      expect(() => editor.getActionHandler("previewAIOperations")({type: "previewAIOperations", editId: type, summary: "Arrange", operations: [operation]})).toThrow(/Unsupported operation type/)
    })
  })

  it("exposes layout rules through the schema capability topic", async () => {
    await withAIEditor("<p>Text</p>", editor => {
      expect(editor.getActionHandler("readAIEditorCapabilities")({type: "readAIEditorCapabilities"}) as any).toMatchObject({topics: ["schema", "elements", "styles"], preflightTool: "check_document_change"})
      expect(editor.getActionHandler("readAIEditorCapabilities")({type: "readAIEditorCapabilities", topic: "schema", query: "layout:slides"})).toMatchObject({entries: [{name: "slides"}]})
      expect(() => editor.getActionHandler("readAIEditorCapabilities")({type: "readAIEditorCapabilities", topic: "layouts"})).toThrow("Unknown capability topic")
    })
  })
})

it("rejects combining a nested move and layout conversion", async () => {
  await withAIEditor('<figure><p>source</p></figure><blockquote><p>destination</p></blockquote>', editor => {
    const target = aiElementTarget(editor, "figure"), destination = aiElementTarget(editor, "blockquote")
    const before = editor.toHTML(true)
    expect(() => editor.getActionHandler("previewAIOperations")({
      type: "previewAIOperations", editId: "moved-layout", summary: "Move and lay out", operations: [
        {type: "move", target, destination, position: "append"},
        {type: "set_styles", target, styles: {display: "flex"}},
      ],
    })).toThrow(/overlap/)
    expect(editor.toHTML(true)).toBe(before)
  })
})

describe("AI proposals stay within what authors can set", () => {
  const bodyTarget = (editor: DOMEditor) => (editor.features.state.actions.readAIDocument({type: "readAIDocument"}) as {target: string}).target

  it("offers the authoring guide in the capabilities overview", async () => {
    await withAIEditor("<p>Text</p>", editor => {
      const overview = editor.getActionHandler("readAIEditorCapabilities")({type: "readAIEditorCapabilities"}) as {authoring: {links: string[], elements: string[]}}
      expect(overview.authoring.links.join("\n")).toContain("ww-popup")
      expect(overview.authoring.elements.join("\n")).toContain("<details>")
    })
  })

  it("inserts a popup in the shape the Popup control makes", async () => {
    await withAIEditor("<p>Plants make sugar.</p>", editor => {
      const state = editor.features.state.actions
      state.previewAIOperations({type: "previewAIOperations", editId: "popup", summary: "Explain a term", operations: [{type: "insert_html", target: bodyTarget(editor), position: "append",
        html: `<p>It is called <span class="ww-popup"><button type="button" popovertarget="popup-ps" style="anchor-name: --popup-ps">photosynthesis</button></span>.</p><div class="ww-popup-content" id="popup-ps" role="dialog" popover="auto" style="position-anchor: --popup-ps"><p>Making sugar from light.</p></div>`}]})
      expect(document.querySelector(".ww-popup button[popovertarget='popup-ps']")?.textContent).toBe("photosynthesis")
      expect(document.querySelector("#popup-ps[popover]")).not.toBeNull()
      state.rejectAIEdit({type: "rejectAIEdit", editId: "popup"})
    })
  })

  it("sends back invented classes and properties but keeps what the document uses", async () => {
    await withAIEditor(`<blockquote class="note" style="--accent: teal">Old</blockquote><p>Text</p>`, editor => {
      const state = editor.features.state.actions
      const before = editor.toHTML(true)
      expect(() => state.previewAIOperations({type: "previewAIOperations", editId: "class", summary: "Add a note", operations: [{type: "insert_html", target: bodyTarget(editor), position: "append",
        html: `<p class="callout" style="font-variant: small-caps">New</p>`}]})).toThrow(/class="callout"[\s\S]*style "font-variant"/)
      expect(() => state.previewAIOperations({type: "previewAIOperations", editId: "styles", summary: "Color it", operations: [
        {type: "set_styles", target: aiElementTarget(editor, "p"), styles: {"--brand": "red"}}]})).toThrow(/style "--brand"/)
      expect(editor.toHTML(true)).toBe(before)
      state.previewAIOperations({type: "previewAIOperations", editId: "kept", summary: "Add a note", operations: [{type: "insert_html", target: bodyTarget(editor), position: "append",
        html: `<blockquote class="note ww-float-right" style="--accent: teal; border: 1px solid">New</blockquote>`}]})
      expect(document.querySelectorAll("blockquote.note")).toHaveLength(2)
      state.rejectAIEdit({type: "rejectAIEdit", editId: "kept"})
    })
  })
})

describe("AI document reads", () => {
  it("reads the whole body for an empty target or BODY, and explains an unknown target", async () => {
    await withAIEditor("<p>Text</p>", editor => {
      const state = editor.features.state.actions
      for(const target of ["", "BODY", "body"]) {
        expect(state.readAIDocument({type: "readAIDocument", target})).toMatchObject({tagName: "body", html: "<p>Text</p>"})
      }
      expect(() => state.readAIDocument({type: "readAIDocument", target: "made-up"})).toThrow(/Unknown target "made-up".*omit target/)
    })
  })
})

describe("AI proposal feedback", () => {
  const bodyTarget = (editor: DOMEditor) => (editor.features.state.actions.readAIDocument({type: "readAIDocument"}) as {target: string}).target

  it("names what the active-content filter removes and keeps blocks out of paragraphs", async () => {
    await withAIEditor("<p id=\"lines\">One<br>Two</p>", editor => {
      const state = editor.features.state.actions
      expect(() => state.previewAIOperations({type: "previewAIOperations", editId: "active", summary: "Add", operations: [{type: "insert_html", target: bodyTarget(editor), position: "append",
        html: `<nav contenteditable="false"><a href="#lines" onclick="go()">Go</a></nav>`}]})).toThrow(/contenteditable on <nav>, onclick on <a>/)
      const paragraph = aiElementTarget(editor, "#lines")
      expect(() => state.previewAIOperations({type: "previewAIOperations", editId: "block", summary: "List", operations: [{type: "insert_html", target: paragraph, position: "append",
        html: "<ol><li>Three</li></ol>"}]})).toThrow(/<ol> cannot go inside <p>.*replace_html/)
    })
  })

  it("explains overlapping operations and accepts a change of the body's styles", async () => {
    await withAIEditor("<figure><p>Text</p></figure>", editor => {
      const state = editor.features.state.actions
      const figure = aiElementTarget(editor, "figure"), paragraph = aiElementTarget(editor, "p")
      expect(() => state.previewAIOperations({type: "previewAIOperations", editId: "overlap", summary: "Edit", operations: [
        {type: "replace_html", target: figure, html: "<figure><p>New</p></figure>"}, {type: "set_text", target: paragraph, text: "Other"}]})).toThrow(/targets <p>, which an earlier operation/)
      state.previewAIOperations({type: "previewAIOperations", editId: "theme", summary: "Color the page", operations: [{type: "set_styles", target: bodyTarget(editor), styles: {"background-color": "#eef6ff"}}]})
      expect(document.body.style.backgroundColor).not.toBe("")
      state.rejectAIEdit({type: "rejectAIEdit", editId: "theme"})
    })
  })
})

describe("AI formulas", () => {
  it("inserts block MathML as a native sibling and rejects a block formula inside prose", async () => {
    await withAIEditor("<p>Area</p>", editor => {
      const state = editor.features.state.actions
      const body = (state.readAIDocument({type: "readAIDocument"}) as {target: string}).target
      expect(() => state.checkAIOperations({type: "checkAIOperations", operations: [
        {type: "insert_html", target: body, position: "append", html: '<p><math display="block"><mi>A</mi></math></p>'},
      ]})).toThrow("Invalid children in <p>")
      state.previewAIOperations({type: "previewAIOperations", editId: "formula", summary: "Add a formula", operations: [{type: "insert_html", target: body, position: "append",
        html: `<math display="block"><mrow><mi>A</mi><mo>=</mo><mfrac><mrow><mi>a</mi><mi>h</mi></mrow><mn>2</mn></mfrac></mrow></math>`}]})
      expect(document.querySelector("math mfrac mn")?.textContent).toBe("2")
      state.rejectAIEdit({type: "rejectAIEdit", editId: "formula"})
    })
  })
})
