// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import '@testing-library/jest-dom/vitest'
import * as Y from "yjs"

import { DOMEditor } from "../domeditor"
import { SelectionFeature, nativeCaretHosts } from "./selection"
import { $, pathFromNode, widgetHostForShadowInteraction, widgetSlotContentFromCoords } from "../utility"
import {hasPresentationState, presentationStateElements, setPresentationState, setPresentationStates} from "../presentation-state.js"
import { replayHostPointer, selectionChangeEvent } from "../editor-bridge"
import {elementAttributeState, elementAttributeTargetId} from "../element-attributes"
import {sharedDOMBody} from "../domdoc"
import {hasAnchorTarget} from "../anchor-positioning.test-utils"
import {openFrameLinksInNewTabs} from "../frame-links"
import {
  createSelectionHarness,
  middleClick,
  pointerClick,
  press,
} from "./selection.test-utils"

const {setup, teardown, appendToBody, el, renderTextRects} = createSelectionHarness(vi)

let editor: DOMEditor
let feature: SelectionFeature

beforeEach(() => {
  ({editor, feature} = setup())
})

afterEach(() => teardown())

describe("document listeners", () => {
  // happy-dom fires selectionchange for Selection methods (setPosition,
  // setBaseAndExtent) but not for direct Range mutations (selectNode), so
  // this integration test uses a caret move.
  it("applies markers on selection change", async () => {
    const p = el("p", "hello")
    $.move(p.firstChild!, 2)
    await new Promise(resolve => setTimeout(resolve))
    expect(hasPresentationState(p, "text-selected")).toBe(true)
  })

  it("restores the default paragraph when a shared change removes the final node", async () => {
    const p = el("p", "hello")
    await vi.waitFor(() => {
      expect(editor.doc.body.firstChild?.toString()).toBe("<p>hello</p>")
    }, {timeout: 5_000})
    $.move(p.firstChild!, 2)
    feature.processSelection()

    editor.doc.doc.transact(() => editor.doc.body.delete(0, editor.doc.body.length), "remote-test")
    await vi.waitFor(() => {
      expect(editor.toHTML(true)).toBe("<p></p>")
      expect($.anchor).toBe(document.body.firstElementChild)
      expect($.anchorOffset).toBe(0)
      expect($.isEmptyDocumentSelection).toBe(false)
    }, {timeout: 5_000})
  })

  it("posts the default paragraph breadcrumb when a shared change removes the final node", async () => {
    const heading = el("h2", "hello")
    await vi.waitFor(() => {
      expect(editor.doc.body.firstChild).toMatchObject({nodeName: "h2"})
    }, {timeout: 5_000})
    $.move(heading.firstChild!, 2)
    feature.processSelection()
    await new Promise<void>(resolve => queueMicrotask(resolve))
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})

    editor.doc.doc.transact(() => editor.doc.body.delete(0, editor.doc.body.length), "remote-test")
    await vi.waitFor(() => {
      expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
        type: selectionChangeEvent,
        bridgeNonce: editor.trustedScriptNonce,
        detail: expect.objectContaining({
          path: [
            {path: [], name: "Document", icon: "Document"},
            {path: [0], name: "Paragraph", icon: "Paragraph"},
          ],
        }),
      }), window.location.origin)
    }, {timeout: 5_000})
  })

  it("posts a user-facing selection path through the bridge", () => {
    document.body.innerHTML = "<blockquote><p>hello</p></blockquote>"
    const paragraph = document.querySelector("p")!
    $.move(paragraph.firstChild!, 2)
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})

    editor.postSelectionPath()

    expect(postMessage).toHaveBeenCalledWith({
      type: selectionChangeEvent,
      bridgeNonce: editor.trustedScriptNonce,
      documentReplicaId: undefined,
      detail: expect.objectContaining({
        selectedElementTypes: expect.any(Array),
        distribution: null,
        distributionGeneral: expect.objectContaining({path: null}),
        documentLayout: {mode: "document", canConvert: true, zoom: 100, conversions: {document: null, canvas: null, slides: null, board: null}},
        path: [
          {path: [], name: "Document", icon: "Document"},
          {
            path: [0, 0],
            name: "Paragraph",
            icon: "Paragraph",
            sections: [{path: [0], type: "blockquote", name: "Quote", icon: "Quote"}],
          },
        ],
      }),
    }, window.location.origin)
  })
  it.each(["svg", "g", "text", "circle", "p", "test-widget"])("omits graphic children from the breadcrumb when selection is inside %s", selector => {
    document.body.innerHTML='<blockquote><!--keep--><svg viewBox="0 0 100 100"><g><rect width="100" height="100"></rect><text>Label</text><svg><circle r="5"></circle></svg><foreignObject><div><p>Embedded text</p><test-widget></test-widget></div></foreignObject></g></svg></blockquote>'
    const target=document.querySelector(selector)!
    $.move(target.localName === "text" ? target.firstChild! : target,0)
    const before=document.body.innerHTML
    const post=vi.spyOn(editor,"postHostMessage")
    editor.postSelectionPath()
    const message=post.mock.lastCall![0] as {detail:{path:unknown[]}}
    expect(message.detail.path).toEqual([
      {path:[],name:"Document",icon:"Document"},
      {path:[0,1],name:"Graphic",icon:"Graphic",sections:[{path:[0],type:"blockquote",name:"Quote",icon:"Quote"}]},
    ])
    expect(document.body.innerHTML).toBe(before)
  })

  it("ends the breadcrumb at a captured document widget while its control retains a page caret", () => {
    editor.schema.extendWidgets([{tagName: "demo-widget", editingConfig: {content: "flow*"}}])
    document.body.innerHTML = '<demo-widget role="document"><demo-page><p>Text</p></demo-page></demo-widget>'
    const widget = document.body.firstElementChild!
    const button = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(document.createElement("slot"), button)
    const text = widget.querySelector("p")!.firstChild!
    $.move(text, 1)
    feature.processSelection()
    const post = vi.spyOn(editor, "postHostMessage")

    button.focus()
    button.click()
    editor.postSelectionPath()
    expect(feature.captureSelectedElement).toBe(widget)
    expect($.anchor).toBe(text)
    expect(post.mock.lastCall?.[0]).toMatchObject({
      type: selectionChangeEvent,
      detail: {capture: true, element: {path: [0]}, path: [{path: [0], fillViewport: true}]},
    })

    button.blur()
    $.move(text, 2)
    feature.processSelection()
    editor.postSelectionPath()
    expect(feature.captureSelectedElement).toBeNull()
    expect(post.mock.lastCall?.[0]).toMatchObject({
      type: selectionChangeEvent,
      detail: {path: [{path: [0]}, {path: [0, 0]}, {path: [0, 0, 0], name: "Paragraph"}]},
    })
  })

  it("posts the template instead of BODY as the top-level breadcrumb item", () => {
    document.body.innerHTML = '<demo-widget role="document"></demo-widget>'
    const template = document.body.firstElementChild!
    $.selectElement(template)
    feature.processSelection()
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})
    postMessage.mockClear()

    editor.postSelectionPath()

    expect(postMessage).toHaveBeenCalledWith({
      type: selectionChangeEvent,
      bridgeNonce: editor.trustedScriptNonce,
      documentReplicaId: undefined,
      detail: expect.objectContaining({
        documentLayout: {mode: "document", canConvert: false, zoom: 100, conversions: {
          document: "A custom document template owns this document's layout.",
          canvas: "A custom document template owns this document's layout.",
          slides: "A custom document template owns this document's layout.",
          board: "A custom document template owns this document's layout.",
        }},
        path: [{path: [0], name: "Widget", literalName: true, icon: "Packages", fillViewport: true}],
        nodeSelected: true,
        element: {
          path: [0],
          targetId: expect.any(String),
          localName: "demo-widget",
          namespaceURI: "http://www.w3.org/1999/xhtml",
          name: "Widget",
          icon: "Packages",
          attributes: {role: "document"},
        },
        distribution: expect.objectContaining({path: [0]}),
        distributionGeneral: expect.objectContaining({path: null}),
      }),
    }, window.location.origin)
  })

  it("posts authored attributes only for an exact quote selection", () => {
    document.body.innerHTML = '<blockquote cite="source.html" class="authored ◆stale-marker" contenteditable="false" spellcheck="true">Quote</blockquote>'
    const quote = document.querySelector("blockquote")!
    $.move(quote.firstChild!, 2)
    feature.actions.selectSection({type: "selectSection", path: [0]})
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})

    editor.postSelectionPath()

    const message = postMessage.mock.lastCall?.[0] as {detail: {element?: unknown}}
    expect(message.detail.element).toEqual({
      path: [0],
      targetId: expect.any(String),
      localName: "blockquote",
      namespaceURI: "http://www.w3.org/1999/xhtml",
      name: "Quote",
      icon: "Quote",
      attributes: {cite: "source.html", class: "authored"},
    })

    feature.clearSelectedSection()
    $.move(quote.firstChild!, 2)
    editor.postSelectionPath()
    const textMessage = postMessage.mock.lastCall?.[0] as {detail: {element?: unknown}}
    expect(textMessage.detail.element).toBeUndefined()
  })

  it("edits, renames, and removes attributes without losing selection markers", () => {
    document.body.innerHTML = '<blockquote cite="source.html" class="authored"></blockquote>'
    const quote = document.querySelector("blockquote")!
    setPresentationState(quote, "element-selected")
    const target = elementAttributeState(quote, [0])

    editor.features.manipulation.actions.setElementAttribute({...target, type: "setElementAttribute", name: "open", value: ""})
    editor.features.manipulation.actions.setElementAttribute({
      ...target,
      type: "setElementAttribute",
      name: "data-cite",
      previousName: "cite",
      value: "source.html",
    })
    editor.features.manipulation.actions.setElementAttribute({...target, type: "setElementAttribute", name: "class", value: "changed ◆injected"})

    expect(quote).toHaveAttribute("open", "")
    expect(quote).not.toHaveAttribute("cite")
    expect(quote).toHaveAttribute("data-cite", "source.html")
    expect(quote).toHaveClass("changed")
    expect(hasPresentationState(quote, "element-selected")).toBe(true)
    expect(quote).not.toHaveClass("◆injected")

    editor.features.manipulation.actions.setElementAttribute({...target, type: "setElementAttribute", name: "class", value: null})
    expect(quote).not.toHaveClass("changed")
    expect(hasPresentationState(quote, "element-selected")).toBe(true)
  })

  it.each(["replacement", "insertion"])("rejects stale same-tag attribute targets after %s", change => {
    document.body.innerHTML = '<blockquote cite="original"></blockquote>'
    const original = document.body.firstElementChild!
    const target = elementAttributeState(original, [0])
    const other = document.createElement("blockquote")
    if(change === "replacement") original.replaceWith(other)
    else document.body.prepend(other)

    expect(() => editor.features.manipulation.actions.setElementAttribute({
      ...target, type: "setElementAttribute", name: "title", value: "stale",
    })).toThrow("selected element changed")
    expect(other.hasAttribute("title")).toBe(false)
    expect(original.hasAttribute("title")).toBe(false)

    const current = elementAttributeState(other, [0])
    editor.features.manipulation.actions.setElementAttribute({
      ...current, type: "setElementAttribute", name: "title", value: "current",
    })
    expect(other.getAttribute("title")).toBe("current")
    expect(editor.toHTML(true)).not.toContain("targetId")
    expect(sharedDOMBody(editor.doc.doc).toString()).not.toContain("targetId")
  })

  it("rejects path-only attribute edits without a captured identity", () => {
    document.body.innerHTML = '<p></p>'
    expect(() => editor.features.manipulation.actions.setElementAttribute({
      type: "setElementAttribute", path: [0], localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml",
      name: "title", value: "unverified",
    })).toThrow("selected element changed")
    expect(document.querySelector("p")!.hasAttribute("title")).toBe(false)
  })

  it("rejects an attribute edit after a remote same-tag replacement", () => {
    document.body.innerHTML = '<blockquote title="original"></blockquote>'
    const original = document.body.firstElementChild!
    $.selectElement(original)
    editor.doc.syncFromDOM()
    const target = elementAttributeState(original, [0])
    const remote = new Y.Doc()
    try {
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
      remote.transact(() => {
        const body = sharedDOMBody(remote)
        body.delete(0, 1)
        const replacement = new Y.XmlElement("blockquote")
        replacement.setAttribute("title", "remote")
        body.insert(0, [replacement])
      })
      Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(remote), "remote-replacement")
      const replacement = document.body.firstElementChild!
      expect(replacement).not.toBe(original)
      expect(() => editor.features.manipulation.actions.setElementAttribute({
        ...target, type: "setElementAttribute", name: "title", value: "stale",
      })).toThrow("selected element changed")
      expect(replacement.getAttribute("title")).toBe("remote")
    }
    finally { remote.destroy() }
  })

  it("keeps case-only HTML attribute renames through collaboration history", () => {
    document.body.innerHTML = '<p data-note="original" class="authored"></p>'
    const paragraph = document.querySelector("p")!
    setPresentationState(paragraph, "element-selected")
    const target = elementAttributeState(paragraph, [0])
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    editor.features.manipulation.actions.setElementAttribute({
      ...target, type: "setElementAttribute", name: "DATA-NOTE", previousName: "data-note", value: "updated",
    })
    editor.features.manipulation.actions.setElementAttribute({
      ...target, type: "setElementAttribute", name: "CLASS", previousName: "class", value: "changed",
    })
    expect(paragraph.getAttribute("data-note")).toBe("updated")
    expect(hasPresentationState(paragraph, "element-selected")).toBe(true)
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expect(document.querySelector("p")!.getAttribute("data-note")).toBe("original")
    editor.doc.redo()
    expect(document.querySelector("p")!.getAttribute("data-note")).toBe("updated")
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("keeps SVG attribute renames case-sensitive", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    svg.setAttribute("data-note", "original")
    document.body.replaceChildren(svg)
    editor.features.manipulation.actions.setElementAttribute({
      ...elementAttributeState(svg, [0]), type: "setElementAttribute", name: "DATA-NOTE", previousName: "data-note", value: "updated",
    })
    expect(svg.hasAttribute("data-note")).toBe(false)
    expect(svg.getAttribute("DATA-NOTE")).toBe("updated")
  })

  it("renames case-only namespace prefixes without retaining the old attribute", () => {
    const paragraph = document.createElement("p")
    const xmlns = "http://www.w3.org/2000/xmlns/"
    paragraph.setAttributeNS(xmlns, "xmlns:p", "urn:lower")
    paragraph.setAttributeNS(xmlns, "xmlns:P", "urn:upper")
    paragraph.setAttributeNS("urn:lower", "p:note", "original")
    // Happy DOM lacks the browser's case-sensitive namespace lookup.
    Object.defineProperty(paragraph, "lookupNamespaceURI", {value: (prefix: string) => prefix === "P" ? "urn:upper" : "urn:lower"})
    document.body.replaceChildren(paragraph)
    editor.features.manipulation.actions.setElementAttribute({
      ...elementAttributeState(paragraph, [0]), type: "setElementAttribute", name: "P:note", previousName: "p:note", value: "updated",
    })
    expect(paragraph.getAttributeNS("urn:lower", "note")).toBeNull()
    expect(paragraph.getAttributeNS("urn:upper", "note")).toBe("updated")
  })

  it("rejects active attributes, unsafe URLs, and stale element paths", () => {
    document.body.innerHTML = "<blockquote></blockquote>"
    const target = {
      ...elementAttributeState(document.body.firstElementChild!, [0]),
      type: "setElementAttribute" as const,
    }

    expect(() => editor.features.manipulation.actions.setElementAttribute({...target, name: "onclick", value: "alert(1)"})).toThrow()
    expect(() => editor.features.manipulation.actions.setElementAttribute({...target, name: "cite", value: "javascript:alert(1)"})).toThrow()
    expect(() => editor.features.manipulation.actions.setElementAttribute({...target, name: "srcdoc", value: "<script></script>"})).toThrow()

    document.body.innerHTML = "<div></div>"
    expect(() => editor.features.manipulation.actions.setElementAttribute({...target, name: "title", value: "Quote"})).toThrow(
      "selected element changed",
    )
  })

  it.each(["script", "style"])("keeps <%s> and all of its attributes read-only", localName => {
    document.body.replaceChildren(document.createElement(localName))
    const target = {
      ...elementAttributeState(document.body.firstElementChild!, [0]),
      type: "setElementAttribute" as const,
    }

    expect(() => editor.features.manipulation.actions.setElementAttribute({
      ...target,
      name: localName === "script" ? "src" : "media",
      value: "example",
    })).toThrow("not editable")
    expect(document.body.firstElementChild?.attributes).toHaveLength(0)
  })
  it("omits mark wrappers from the posted selection path", () => {
    document.body.innerHTML = "<blockquote><p><strong><span>hello</span></strong></p></blockquote>"
    $.move(document.querySelector("span")!.firstChild!, 2)
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})

    editor.postSelectionPath()

    expect(postMessage).toHaveBeenLastCalledWith({
      type: selectionChangeEvent,
      bridgeNonce: editor.trustedScriptNonce,
      documentReplicaId: undefined,
      detail: expect.objectContaining({
        selectedElementTypes: expect.any(Array),
        distribution: null,
        distributionGeneral: expect.objectContaining({path: null}),
        documentLayout: {mode: "document", canConvert: true, zoom: 100, conversions: {document: null, canvas: null, slides: null, board: null}},
        path: [
          {path: [], name: "Document", icon: "Document"},
          {
            path: [0, 0],
            name: "Paragraph",
            icon: "Paragraph",
            sections: [{path: [0], type: "blockquote", name: "Quote", icon: "Quote"}],
          },
        ],
      }),
    }, window.location.origin)
  })
  it("keeps blockquote metadata on the next structural breadcrumb item", () => {
    document.body.innerHTML = "<blockquote><p>hello</p></blockquote>"
    $.move(document.querySelector("p")!.firstChild!, 2)
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})

    editor.postSelectionPath()

    const message = postMessage.mock.lastCall?.[0] as {detail: {path: Array<{sections?: Array<{type: string}>}>}}
    expect(message.detail.path).toHaveLength(2)
    expect(message.detail.path[1].sections?.map(section => section.type)).toEqual(["blockquote"])
  })
  it("attaches an empty quote to its structural parent", () => {
    document.body.innerHTML = "<blockquote></blockquote>"
    $.move(document.querySelector("blockquote")!, 0)
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})

    editor.postSelectionPath()

    const message = postMessage.mock.lastCall?.[0] as {detail: {path: Array<{name: string, sections?: unknown[]}>}}
    expect(message.detail.path).toEqual([{
      path: [],
      name: "Document",
      icon: "Document",
      sections: [{path: [0], type: "blockquote", name: "Quote", icon: "Quote"}],
    }])
  })
  it("selects a blockquote from its breadcrumb", () => {
    document.body.innerHTML = "<blockquote><p>hello</p></blockquote>"
    const quote = document.querySelector("blockquote")!
    $.move(quote.querySelector("p")!.firstChild!, 2)
    feature.actions.selectSection({type: "selectSection", path: [0]})
    expect(feature.selectedSectionElement).toBe(quote)
    expect(hasPresentationState(quote, "element-selected")).toBe(true)
  })
  it("posts a gap position through the bridge", () => {
    document.body.innerHTML = "<p>a</p><p>b</p>"
    const firstParagraph = document.querySelector("p")!
    $.selectGap(firstParagraph)
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})

    editor.postSelectionPath()

    expect(postMessage).toHaveBeenLastCalledWith({
      type: selectionChangeEvent,
      bridgeNonce: editor.trustedScriptNonce,
      documentReplicaId: undefined,
      detail: expect.objectContaining({
        distribution: null,
        distributionGeneral: expect.objectContaining({path: null}),
        documentLayout: {mode: "document", canConvert: true, zoom: 100, conversions: {document: null, canvas: null, slides: null, board: null}},
        path: [{path: [], name: "Document", icon: "Document"}],
        gap: {parentPath: [], offset: 1},
      }),
    }, window.location.origin)
  })
  it("posts the focused widget path instead of its projected outer gap", () => {
    const widget = document.createElement("editable-widget")
    const editable = document.createElement("div")
    editable.contentEditable = "true"
    widget.attachShadow({mode: "open"}).append(editable)
    appendToBody(widget)
    editable.focus()
    document.getSelection()?.setPosition(document.body, 0)
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})

    editor.postSelectionPath()

    const message = postMessage.mock.lastCall?.[0] as {detail: {path: Array<{path: number[]}>, capture?: boolean, gap?: unknown}}
    expect(message.detail.path.at(-1)?.path).toEqual([0])
    expect(message.detail.capture).toBe(true)
    expect(message.detail).not.toHaveProperty("gap")
  })
  it.each(["ctrlKey", "metaKey"])("does not node-select with %s and a primary click", modifier => {
    const widget = el("interactive-widget")
    const target = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(target)
    const received = vi.fn()
    target.addEventListener("click", received)
    const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue(modifier === "metaKey" ? "MacIntel" : "Win32")
    try {
      pointerClick(target, new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true, [modifier]: true}))
      expect(feature.captureSelectedWidget).toBe(widget)
      expect(received).toHaveBeenCalledOnce()
      expect(hasPresentationState(document.body, "key-mod-down")).toBe(false)
    }
    finally { platform.mockRestore() }
  })

  it("cycles the live authored path, marks each exact node, and wraps below Document", () => {
    document.body.innerHTML = '<blockquote><!--keep--><p>Before <span><strong>word</strong></span></p></blockquote>'
    const original = editor.toHTML(true)
    const leaf = document.querySelector("strong")!
    const path = [leaf, leaf.parentElement!, document.querySelector("p")!, document.querySelector("blockquote")!, leaf]
    const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
    try {
      for(const [index, target] of path.entries()) {
        const {down, up, click} = middleClick(leaf)
        expect([down, up, click].every(event => event.defaultPrevented)).toBe(true)
        feature.processSelection(undefined, {scrollIntoView: false})
        expect($.selectedElement).toBe(target)
        const message = [...post.mock.calls].reverse().find(([message]) => message.type === selectionChangeEvent)?.[0]
        expect(message?.detail.path.at(-1)?.path).toEqual(pathFromNode(document.body, target))
        expect(message?.detail.element?.path).toEqual(pathFromNode(document.body, target))
        expect(hasPresentationState(target, "element-selected")).toBe(true)
        if(index) expect(hasPresentationState(path[index - 1], "element-selected")).toBe(false)
        expect($.isDocumentSelection).toBe(false)
      }
    }
    finally { post.mockRestore() }
    expect(middleClick(document.body).click.defaultPrevented).toBe(true)
    expect($.selectedElement).toBe(leaf)
    expect(editor.toHTML(true)).toBe(original)
  })

  it("starts at a different leaf and follows new parents after a live DOM move", () => {
    document.body.innerHTML = '<blockquote><p><span>A</span><em>B</em></p></blockquote><blockquote id="destination"></blockquote>'
    const first = document.querySelector("span")!, second = document.querySelector("em")!
    const paragraph = document.querySelector("p")!, destination = document.querySelector("#destination")!
    middleClick(first)
    middleClick(first)
    expect($.selectedElement).toBe(paragraph)
    middleClick(second)
    expect($.selectedElement).toBe(second)
    middleClick(second)
    expect($.selectedElement).toBe(paragraph)
    destination.append(paragraph)
    middleClick(second)
    expect($.selectedElement).toBe(second)
    middleClick(second)
    expect($.selectedElement).toBe(paragraph)
    middleClick(second)
    expect($.selectedElement).toBe(destination)
  })

  it.each(["img", "figcaption", "br", "wbr", "rect"])("middle-click selects the exact authored <%s>", tag => {
    document.body.innerHTML = '<figure><img><figcaption>Caption</figcaption></figure><p>a<br>b<wbr>c</p><svg><rect/></svg>'
    const target = document.querySelector(tag)!
    middleClick(target)
    expect($.selectedElement).toBe(target)
    expect(editor.features.manipulation.styleTarget).toBe(target)
    expect(hasPresentationState(target, "element-selected")).toBe(true)
    middleClick(target)
    expect($.selectedElement).toBe(target.parentElement)
  })

  it.each(["host", "shadow"])("stops below the document template and leaves its %s surface unselected", surface => {
    document.body.innerHTML = '<demo-widget role="document"><p>hello</p></demo-widget>'
    const template = document.body.firstElementChild!
    const paragraph = template.firstElementChild!
    const button = document.createElement("button")
    template.attachShadow({mode: "open"}).append(button, document.createElement("slot"))
    const target = surface === "host" ? template : button
    middleClick(paragraph)
    expect($.selectedElement).toBe(paragraph)
    middleClick(paragraph)
    expect($.selectedElement).toBe(paragraph)
    expect($.isDocumentSelection).toBe(false)
    middleClick(target)
    expect($.selectedElement).toBe(paragraph)
    expect(feature.isCaptureSelection).toBe(false)
  })

  it.each([false, true])("selects authored link contents and lets the frame open the link (covered: %s)", covered => {
    document.body.innerHTML = '<p><a href="https://example.com/"><strong>Link</strong></a></p>'
    const label = document.querySelector("strong")!
    const opened = vi.spyOn(window, "open").mockImplementation(() => null)
    const disconnect = openFrameLinksInNewTabs(window)
    const surface = document.createElement("div")
    surface.setAttribute("part", "node-drag-surface")
    if(covered) editor.addAppendix(surface)
    const hit = vi.spyOn(document, "elementFromPoint").mockReturnValue(label)
    try {
      const activation = vi.fn((event: Event) => expect(event.defaultPrevented).toBe(false))
      const target = covered ? surface : label
      target.addEventListener("auxclick", activation)
      const {down, up} = middleClick(target)
      expect(down.defaultPrevented).toBe(covered)
      expect(up.defaultPrevented).toBe(covered)
      expect($.selectedElement).toBe(label)
      expect(activation).toHaveBeenCalledOnce()
      expect(opened).toHaveBeenCalledWith("https://example.com/", "_blank", "noopener,noreferrer")
    }
    finally { hit.mockRestore(); disconnect(); opened.mockRestore() }
  })

  it.each(["open", "closed", "light-button", "light-control"] as const)("selects a captured atomic widget from its %s surface", kind => {
    const widget = document.createElement("interactive-widget")
    const target = kind === "light-control" ? document.createElement("input") : document.createElement("button")
    if(kind === "open" || kind === "closed") widget.attachShadow({mode: kind}).append(target)
    else widget.append(target)
    appendToBody(widget)
    feature.captureElement(widget)
    target.focus()
    const received = vi.fn()
    for(const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "auxclick"]) target.addEventListener(type, received)
    middleClick(target)
    expect(received).not.toHaveBeenCalled()
    expect($.selectedElement).toBe(widget)
    expect(feature.isCaptureSelection).toBe(false)
    expect(hasPresentationState(widget, "element-selected")).toBe(true)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
  })

  it("leaves middle clicks in appendix controls alone", () => {
    const paragraph = el("p", "hello")
    feature.selectElement(paragraph)
    const control = document.createElement("button")
    editor.addAppendix(control)
    const {down, up, click} = middleClick(control)
    expect([down, up, click].some(event => event.defaultPrevented)).toBe(false)
    expect($.selectedElement).toBe(paragraph)
  })

  it("selects authored media beneath its interaction shield", () => {
    const media = el("video")
    const shield = document.createElement("div")
    shield.setAttribute("part", "media-interaction-shield")
    editor.addAppendix(shield)
    const hit = vi.spyOn(document, "elementFromPoint").mockReturnValue(media)
    try {
      expect(middleClick(shield).click.defaultPrevented).toBe(true)
      expect($.selectedElement).toBe(media)
      expect(feature.isCaptureSelection).toBe(false)
    }
    finally { hit.mockRestore() }
  })

  it("ends a moved middle press without selecting an element", () => {
    const p = el("p", "hello")
    const init = {bubbles: true, composed: true, cancelable: true}
    p.dispatchEvent(new PointerEvent("pointerdown", {...init, button: 1, buttons: 4, clientX: 5}))
    p.dispatchEvent(new PointerEvent("pointermove", {...init, buttons: 4, clientX: 55}))
    p.dispatchEvent(new PointerEvent("pointerup", {...init, button: 1, clientX: 5}))
    p.dispatchEvent(new MouseEvent("auxclick", {...init, button: 1, clientX: 5}))
    expect($.selectedElement).toBeUndefined()
  })

  it.each(["host", "open", "closed"] as const)("capture-selects an element-selected widget on an ordinary click in its %s content", kind => {
    const widget = document.createElement("interactive-widget")
    const button = document.createElement("button")
    if(kind !== "host") widget.attachShadow({mode: kind}).append(button)
    appendToBody(widget)
    $.selectElement(widget)
    feature.processSelection()
    expect(feature.isCaptureSelection).toBe(false)
    const target = kind === "host" ? widget : button
    const onPointerDown = vi.fn()
    target.addEventListener("pointerdown", onPointerDown)
    const event = new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true})

    pointerClick(target, event)

    expect(feature.captureSelectedWidget).toBe(widget)
    expect(document.getSelection()?.isCollapsed).toBe(true)
    expect(document.getSelection()?.toString()).toBe("")
    expect(hasPresentationState(widget, "element-selected") && hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(feature.isInDragSelection).toBe(false)
    expect(event.defaultPrevented).toBe(false)
    expect(onPointerDown).toHaveBeenCalledOnce()
    target.dispatchEvent(new MouseEvent("pointerup", {bubbles: true, composed: true}))
    target.dispatchEvent(new MouseEvent("click", {bubbles: true, composed: true}))
    expect(feature.captureSelectedWidget).toBe(widget)
    expect(feature.selectionCaret?.getAttribute("part")).toContain("selection-caret-capture")
  })
  it.each(["open", "closed"] as const)("does not select %s widget text when capturing its interaction", kind => {
    const widget = document.createElement("interactive-widget")
    const text = document.createElement("span")
    text.textContent = "Widget text"
    widget.attachShadow({mode: kind}).append(text)
    appendToBody(widget)
    $.selectElement(widget)
    feature.processSelection()

    pointerClick(text, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))

    const selection = document.getSelection()!
    expect(feature.captureSelectedWidget).toBe(widget)
    expect(selection.isCollapsed).toBe(true)
    expect(selection.anchorNode).toBe(widget.parentNode)
    expect(selection.toString()).toBe("")
  })
  it.each([false, true])("does not capture a widget through its light DOM children (slotted: %s)", slotted => {
    const widget = el("interactive-widget")
    widget.innerHTML = '<span><!--keep--><button>Child control</button></span>'
    if(slotted) widget.attachShadow({mode: "open"}).append(document.createElement("slot"))
    const button = widget.querySelector("button")!
    const received = vi.fn()
    button.addEventListener("pointerdown", received)
    for(const state of ["none", "element", "capture"]) {
      if(state === "element") feature.selectElement(widget)
      else if(state === "capture") feature.captureElement(widget)
      received.mockClear()
      const event = new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true})
      pointerClick(button, event)
      button.focus()
      button.dispatchEvent(new KeyboardEvent("keydown", {key: "a", bubbles: true, composed: true}))
      expect(received).toHaveBeenCalledOnce()
      expect(event.defaultPrevented).toBe(false)
      expect(feature.captureSelectedWidget).toBeNull()
      expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
    }
    expect(editor.toHTML(true)).toContain('<!--keep--><button>Child control</button>')
  })
  it("capture-selects a widget without starting an editor drag from its shadow DOM", () => {
    const widget = document.createElement("interactive-widget")
    const button = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(button)
    appendToBody(widget)
    feature.isInDragSelection = true
    const event = new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true})

    pointerClick(button, event)

    expect(event.defaultPrevented).toBe(false)
    expect(feature.isInDragSelection).toBe(false)
    button.focus()
    expect(feature.captureSelectedWidget).toBe(widget)
    expect(hasPresentationState(widget, "element-selected")).toBe(true)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(feature.isCaptureSelection).toBe(true)
    expect(feature.selectionCaret?.getAttribute("part")).toContain("selection-caret-capture")
    expect(feature.selectionCaret?.getAttribute("part")).not.toContain("selection-caret-node")
    expect(widget.shadowRoot?.activeElement).toBe(button)

    const keydown = new KeyboardEvent("keydown", {key: "a", bubbles: true, composed: true, cancelable: true})
    button.dispatchEvent(keydown)
    expect(keydown.defaultPrevented).toBe(false)
    expect(hasPresentationState(widget, "element-selected")).toBe(true)
    expect(widget.shadowRoot?.activeElement).toBe(button)
  })
  it("focuses a captured widget's custom entry point and retains its input selection on refocus", () => {
    const widget = document.createElement("focus-widget")
    const input = document.createElement("input")
    input.value = "1815"
    widget.attachShadow({mode: "open"}).append(input)
    appendToBody(widget)
    widget.focus = vi.fn(() => { input.focus(); input.select() })
    feature.captureElement(widget)
    expect(feature.focusCapturedWidget()).toBe(true)
    expect(widget.focus).toHaveBeenCalledExactlyOnceWith({preventScroll: true})
    input.setSelectionRange(1, 3)
    expect(feature.focusCapturedWidget()).toBe(true)
    expect(widget.focus).toHaveBeenCalledOnce()
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3])
  })

  it("retains explicit capture of a structural widget part without entering its authored text", () => {
    editor.schema.extendWidgets([
      {tagName: "capture-parts", editingConfig: {content: "capture-part*"}},
      {tagName: "capture-part", editingConfig: {group: "", content: "flow+"}},
    ])
    document.body.innerHTML = '<capture-parts><capture-part style="display:contents"><p>Authored text</p></capture-part></capture-parts>'
    const parent = document.querySelector("capture-parts")!, part = parent.firstElementChild!

    feature.captureElement(part)
    feature.processSelection()

    expect(feature.captureSelectedElement).toBe(part)
    expect(document.getSelection()!.anchorNode).toBe(parent)
    expect(document.getSelection()!.anchorOffset).toBe(0)
    expect(document.getSelection()!.isCollapsed).toBe(true)
    $.move(part.querySelector("p")!.firstChild!, 1)
    feature.processSelection()
    expect(feature.captureSelectedElement).toBeNull()
  })

  it("maintains opt-in native states through capture, element selection, text selection and destruction", () => {
    const widget = document.createElement("state-widget")
    const states = new Set(["widget-owned"])
    Object.defineProperty(widget, "editorStates", {value: states})
    const button = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(button)
    const paragraph = document.createElement("p")
    paragraph.textContent = "outside"
    appendToBody(widget, paragraph)

    button.focus()
    expect([...states]).toEqual(["widget-owned", "ww-element-selected", "ww-element-capture-selected"])
    feature.actions.selectNode({type: "selectNode", path: [0]})
    expect(states).toEqual(new Set(["widget-owned", "ww-element-selected", "ww-atomic-range-selected"]))
    $.move(paragraph.firstChild!, 1)
    document.dispatchEvent(new Event("selectionchange"))
    expect([...states]).toEqual(["widget-owned"])
    button.focus()
    expect(states.has("ww-element-capture-selected")).toBe(true)
    editor.destroy()
    expect([...states]).toEqual(["widget-owned"])
  })

  it("lets scroll events reach only a capture-selected widget", () => {
    const widget = document.createElement("scrolling-widget")
    const scroller = document.createElement("div")
    widget.attachShadow({mode: "open"}).append(scroller)
    appendToBody(widget)
    const onScroll = vi.fn()
    scroller.addEventListener("scroll", onScroll)

    scroller.dispatchEvent(new Event("scroll", {bubbles: true, composed: true}))
    expect(onScroll).not.toHaveBeenCalled()

    pointerClick(scroller, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    scroller.dispatchEvent(new Event("scroll", {bubbles: true, composed: true}))

    expect(hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(onScroll).toHaveBeenCalledOnce()
  })
  it("routes wheel input to the document until the widget is capture-selected", () => {
    const widget = document.createElement("map-widget")
    const map = document.createElement("div")
    widget.attachShadow({mode: "open"}).append(map)
    appendToBody(widget)
    const onWheel = vi.fn((event: WheelEvent) => event.preventDefault())
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
    map.addEventListener("wheel", onWheel)

    const documentWheel = new WheelEvent("wheel", {deltaY: 100, bubbles: true, composed: true, cancelable: true})
    map.dispatchEvent(documentWheel)

    expect(onWheel).not.toHaveBeenCalled()
    expect(documentWheel.defaultPrevented).toBe(true)
    expect(scrollBy).toHaveBeenCalledWith({left: 0, top: 100, behavior: "instant"})

    pointerClick(map, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    const widgetWheel = new WheelEvent("wheel", {deltaY: 100, bubbles: true, composed: true, cancelable: true})
    map.dispatchEvent(widgetWheel)

    expect(hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(onWheel).toHaveBeenCalledOnce()
    expect(widgetWheel.defaultPrevented).toBe(true)
    expect(scrollBy).toHaveBeenCalledOnce()
    scrollBy.mockRestore()
  })
  it("capture-selects interaction retargeted from a closed widget shadow DOM", () => {
    const widget = document.createElement("closed-widget")
    const button = document.createElement("button")
    widget.attachShadow({mode: "closed"}).append(button)
    appendToBody(widget)

    pointerClick(button, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))

    expect(feature.captureSelectedWidget).toBe(widget)
    expect(hasPresentationState(widget, "element-selected") && hasPresentationState(widget, "element-capture-selected")).toBe(true)
  })
  it("keeps capture when a widget control projects the native selection to the gap above it", () => {
    const widget = document.createElement("interactive-widget")
    const button = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(button)
    appendToBody(widget)
    pointerClick(button, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))

    document.getSelection()?.setPosition(document.body, 0)
    document.dispatchEvent(new Event("selectionchange"))

    expect(feature.isCaptureSelection).toBe(true)
    expect(feature.captureSelectedWidget).toBe(widget)
    expect(hasPresentationState(widget, "element-selected") && hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(hasPresentationState(widget, "gap-before-selected")).toBe(false)
    expect(feature.selectionCaret?.getAttribute("part")).toContain("selection-caret-capture")
    expect(feature.selectionCaret?.getAttribute("part")).not.toContain("selection-caret-gap")
  })
  it("downgrades direct widget focus to node selection on blur and follows a later native selection", async () => {
    const widget = document.createElement("interactive-widget")
    widget.tabIndex = 0
    const paragraph = document.createElement("p")
    paragraph.textContent = "outside"
    appendToBody(widget, paragraph)
    widget.focus()
    expect(feature.captureSelectedWidget).toBe(widget)

    widget.blur()
    await Promise.resolve()
    expect(feature.captureSelectedWidget).toBeNull()
    expect($.selectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected")).toBe(true)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)

    document.getSelection()!.setBaseAndExtent(paragraph.firstChild!, 1, paragraph.firstChild!, 4)
    document.dispatchEvent(new Event("selectionchange"))
    expect(document.getSelection()!.toString()).toBe("uts")
    expect(hasPresentationState(paragraph, "text-selected")).toBe(true)
    expect(editor.doc.domSelection).toMatchObject({anchorNode: paragraph.firstChild, anchorOffset: 1, focusNode: paragraph.firstChild, focusOffset: 4})
  })
  it("preserves a selection set by the widget's direct blur handler", async () => {
    const widget = document.createElement("interactive-widget")
    widget.tabIndex = 0
    const paragraph = document.createElement("p")
    paragraph.textContent = "outside"
    appendToBody(widget, paragraph)
    widget.focus()
    widget.addEventListener("blur", () => document.getSelection()!.setPosition(paragraph.firstChild!, 3))
    widget.blur()
    await Promise.resolve()
    document.dispatchEvent(new Event("selectionchange"))
    expect(feature.captureSelectedWidget).toBeNull()
    expect(document.getSelection()!.anchorNode).toBe(paragraph.firstChild)
    expect(document.getSelection()!.anchorOffset).toBe(3)
    expect(editor.doc.domSelection).toMatchObject({anchorNode: paragraph.firstChild, anchorOffset: 3})
  })
  it("keeps capture when focus moves between a widget's shadow controls", async () => {
    const widget = document.createElement("interactive-widget")
    const first = document.createElement("button"), second = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(first, second)
    appendToBody(widget)
    first.focus()
    expect(feature.captureSelectedWidget).toBe(widget)
    second.focus()
    await Promise.resolve()
    expect(feature.captureSelectedWidget).toBe(widget)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(true)
  })
  it("posts capture without a gap when a widget control projects the native selection above it", () => {
    const widget = document.createElement("interactive-widget")
    const button = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(button)
    appendToBody(widget)
    pointerClick(button, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    document.getSelection()?.setPosition(document.body, 0)
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})

    editor.postSelectionPath()

    const message = postMessage.mock.lastCall?.[0] as {detail: {path: Array<{path: number[]}>, capture?: boolean, gap?: unknown}}
    expect(message.detail.path.at(-1)?.path).toEqual([0])
    expect(message.detail.capture).toBe(true)
    expect(message.detail).not.toHaveProperty("gap")
  })
  it("releases persistent capture on the next ordinary editor selection interaction", () => {
    const widget = document.createElement("interactive-widget")
    const button = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(button)
    appendToBody(widget)
    pointerClick(button, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    document.getSelection()?.setPosition(document.body, 0)
    const paragraph = el("p", "hello")

    middleClick(paragraph)

    expect(feature.isCaptureSelection).toBe(false)
    expect($.selectedElement).toBe(paragraph)
    expect(hasPresentationState(paragraph, "element-selected")).toBe(true)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
  })
  it("downgrades capture to node selection when the widget breadcrumb is selected", () => {
    const widget = document.createElement("interactive-widget")
    const button = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(button)
    appendToBody(widget)
    pointerClick(button, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    button.focus()
    // Releasing a widget control can project its native caret above the host.
    button.addEventListener("blur", () => document.getSelection()!.setPosition(document.body, 0))
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(true)

    feature.actions.selectNode({type: "selectNode", path: [0]})

    expect($.selectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected")).toBe(true)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
    expect(feature.isCaptureSelection).toBe(false)
    feature.passiveListeners.selectionchange!(new Event("selectionchange"))
    expect(feature.selectionCaret?.getAttribute("part")).toContain("selection-caret-node")
    expect(feature.selectionCaret?.getAttribute("part")).not.toContain("selection-caret-gap")
    expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(false)
  })
  it("preserves a nested appendix control's own selection during presentation refreshes", () => {
    const paragraph = el("p", "Authored text")
    const control = document.createElement("div"), nested = document.createElement("div")
    const editable = document.createElement("div")
    editable.contentEditable = "true"
    editable.textContent = "Search fonts"
    control.attachShadow({mode: "open"}).append(nested)
    nested.attachShadow({mode: "open"}).append(editable)
    editor.addAppendix(control)
    editable.focus()
    const selection = document.getSelection()!
    selection.setPosition(editable.firstChild!, 3)

    feature.processSelection()

    expect(selection.anchorNode).toBe(editable.firstChild)
    expect(selection.anchorOffset).toBe(3)
    expect(nested.shadowRoot!.activeElement).toBe(editable)
    expect(editor.toHTML(true)).toBe(paragraph.outerHTML)
  })
  it("does not reset a widget's shadow contenteditable selection during input", () => {
    const widget = document.createElement("editable-widget")
    const editable = document.createElement("div")
    editable.contentEditable = "true"
    editable.textContent = "code"
    widget.attachShadow({mode: "open"}).append(editable)
    appendToBody(widget)
    editable.addEventListener("pointerdown", event => event.stopPropagation())

    pointerClick(editable, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    editable.focus()
    const text = editable.firstChild!
    document.getSelection()?.setPosition(text, 2)
    const event = new InputEvent("beforeinput", {
      bubbles: true,
      composed: true,
      cancelable: true,
      data: "x",
      inputType: "insertText",
    })

    editable.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expect(document.getSelection()?.anchorNode).toBe(text)
    expect(document.getSelection()?.anchorOffset).toBe(2)
    expect(hasPresentationState(widget, "element-selected")).toBe(true)
  })
  it("keeps a focused widget selected when its shadow caret projects to an outer gap", () => {
    const widget = document.createElement("editable-widget")
    const editable = document.createElement("div")
    editable.contentEditable = "true"
    editable.textContent = "code"
    widget.attachShadow({mode: "open"}).append(editable)
    appendToBody(widget)

    pointerClick(editable, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    editable.focus()
    document.getSelection()?.setPosition(document.body, 0)

    feature.processSelection()

    expect(hasPresentationState(widget, "element-selected")).toBe(true)
    expect(hasPresentationState(widget, "gap-before-selected")).toBe(false)
  })
  it("keeps an editor range out of a widget's shadow text", async () => {
    const before = el("p", "before")
    const widget = document.createElement("interactive-widget")
    widget.attachShadow({mode: "open"}).textContent = "shadow text"
    appendToBody(widget)
    const after = el("p", "after")

    $.selectRange(before.firstChild!, 0, after.firstChild!, after.textContent!.length)
    feature.processSelection()

    expect(document.getSelection()?.toString()).toBe("beforeafter")
    expect(document.getSelection()?.toString()).not.toContain("shadow text")
    $.move(document.body, 0)
    await Promise.resolve()
  })
  it.each([false, true])("does not construct widget copies when a text range crosses one (backward: %s)", backward => {
    const constructed = vi.fn()
    const tag = `selection-code-widget-${backward}`
    customElements.define(tag, class extends HTMLElement {
      constructor() {
        super()
        constructed()
        this.attachShadow({mode: "open"}).innerHTML = '<div contenteditable="true">code</div>'
      }
    })
    const before = el("p", "before").firstChild!
    const widget = el(tag)
    const after = el("p", "after").firstChild!
    constructed.mockClear()

    $.selectRange(backward ? after : before, 2, backward ? before : after, 2)
    feature.processSelection()
    editor.postSelectionPath()
    editor.postMarkState()
    editor.postCommentState()

    expect(constructed).not.toHaveBeenCalled()
    expect($.anchor).toBe(backward ? after : before)
    expect($.focus).toBe(backward ? before : after)
    expect(hasPresentationState(widget, "atomic-range-selected")).toBe(true)

    $.move(before, 0)
    feature.processSelection()
    expect(hasPresentationState(widget, "atomic-range-selected")).toBe(false)
  })
  it("does not construct widget copies while checking an arrow boundary", () => {
    const constructed = vi.fn()
    const tag = "selection-boundary-widget"
    customElements.define(tag, class extends HTMLElement {
      constructor() {
        super()
        constructed()
      }
    })
    document.body.innerHTML = `<p>before<${tag}>inside</${tag}>after</p>`
    const paragraph = document.querySelector("p")!
    const widget = document.querySelector(tag)!
    const before = paragraph.firstChild!
    constructed.mockClear()

    $.move(before, 2)
    const event = new KeyboardEvent("keydown", {key: "ArrowRight", bubbles: true, cancelable: true})
    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expect($.anchor).toBe(before)
    expect($.anchorOffset).toBe(2)
    expect(widget.isConnected).toBe(true)
    expect(constructed).not.toHaveBeenCalled()
  })
  it("ignores pointerdown on editor-only elements", () => {
    const p = el("p", "hello")
    $.move(p.firstChild!, 2)
    const helper = el("div")
    helper.classList.add("◆", "◆editor-only")
    helper.dispatchEvent(new MouseEvent("pointerdown", {bubbles: true, cancelable: true, ctrlKey: true}))
    expect($.anchor).toBe(p.firstChild)
    expect($.anchorOffset).toBe(2)
  })
  it("ends the drag selection on pointerup", () => {
    feature.isInDragSelection = true
    document.dispatchEvent(new MouseEvent("pointerup", {bubbles: true}))
    expect(feature.isInDragSelection).toBe(false)
  })
  it.each([
    ["ArrowRight", "before"],
    ["ArrowDown", "before"],
    ["ArrowLeft", "after"],
    ["ArrowUp", "after"],
  ] as const)("node-selects an adjacent atomic element on %s from the %s boundary", (key, placement) => {
    document.body.innerHTML = "<p>before</p>\n<interactive-widget></interactive-widget>\n<p>after</p>"
    const widget = document.querySelector("interactive-widget")!
    $.selectGap(widget, placement)
    const event = new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect($.selectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected")).toBe(true)
  })
  it.each([
    ["ArrowRight", "before", -1],
    ["ArrowDown", "before", 2],
    ["ArrowLeft", "after", 0],
    ["ArrowUp", "after", 2],
  ] as const)("node-selects an atomic element on %s from a neighboring paragraph", (key, paragraphPosition, textOffset) => {
    document.body.innerHTML = "<p>before</p><interactive-widget></interactive-widget><p>after</p>"
    const widget = document.querySelector("interactive-widget")!
    const paragraph = paragraphPosition === "before" ? widget.previousElementSibling! : widget.nextElementSibling!
    const text = paragraph.firstChild as Text
    $.move(text, textOffset)
    feature.processSelection()
    expect(hasPresentationState(paragraph, "text-selected")).toBe(true)
    const event = new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect($.selectedElement).toBe(widget)
    expect($.isTextSelection).toBe(false)
    expect(presentationStateElements(document, "text-selected")).toHaveLength(0)
    expect(presentationStateElements(document, "element-selected")).toHaveLength(1)
  })
  it("keeps canonical SVG capture ranges when the browser reports no direction", () => {
    document.body.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0H100V100Z"/></svg>'
    const graphic = document.querySelector("svg")!
    feature.captureElement(graphic)
    const selection = document.getSelection()!
    Object.defineProperty(selection, "direction", {configurable: true, value: "none"})
    const setRange = vi.spyOn(selection, "setBaseAndExtent")
    try {
      for(let refresh = 0; refresh < 3; refresh++) {
        document.dispatchEvent(new Event("selectionchange"))
        expect(feature.captureSelectedElement).toBe(graphic)
        expect(hasPresentationState(graphic, "element-capture-selected")).toBe(true)
      }
      expect(setRange).not.toHaveBeenCalled()
      expect(selection.anchorNode).toBe(document.body)
      expect(selection.anchorOffset).toBe(0)
      expect(selection.focusOffset).toBe(1)
    }
    finally { Reflect.deleteProperty(selection, "direction") }
  })

  it("normalizes an externally installed node range to exact forward parent offsets", () => {
    document.body.innerHTML = "<p>before</p><interactive-widget></interactive-widget>"
    const paragraph = document.querySelector("p")!
    const widget = document.querySelector("interactive-widget")!
    $.move(paragraph.firstChild!, 2)
    feature.processSelection()
    const selection = document.getSelection()!
    const setBaseAndExtent = vi.spyOn(selection, "setBaseAndExtent").mockImplementation(() => {})

    try {
      selection.getRangeAt(0).selectNode(widget)
      const index = Array.from(document.body.childNodes).indexOf(widget)
      Object.defineProperties(selection, {
        anchorNode: {configurable: true, value: document.body},
        anchorOffset: {configurable: true, value: index + 1},
        focusNode: {configurable: true, value: document.body},
        focusOffset: {configurable: true, value: index},
        direction: {configurable: true, value: "backward"},
      })
      document.dispatchEvent(new Event("selectionchange"))

      expect(setBaseAndExtent).toHaveBeenCalledWith(document.body, index, document.body, index + 1)
      expect($.selectedElement).toBe(widget)
      expect(hasPresentationState(paragraph, "text-selected")).toBe(false)
      expect(hasPresentationState(widget, "element-selected")).toBe(true)
      expect(hasPresentationState(document.body, "node-selection-active")).toBe(true)
    }
    finally {
      setBaseAndExtent.mockRestore()
      for(const property of ["anchorNode", "anchorOffset", "focusNode", "focusOffset", "direction"]) {
        delete (selection as unknown as Record<string, unknown>)[property]
      }
    }
  })
  it("does not cross a paragraph boundary horizontally from the middle of its text", () => {
    document.body.innerHTML = "<p>before</p><interactive-widget></interactive-widget>"
    const widget = document.querySelector("interactive-widget")!
    $.move(document.querySelector("p")!.firstChild!, 2)
    const event = new KeyboardEvent("keydown", {key: "ArrowRight", bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expect($.selectedElement).not.toBe(widget)
  })
  it.each([
    ["ArrowLeft", "before"],
    ["ArrowUp", "before"],
    ["ArrowRight", "after"],
    ["ArrowDown", "after"],
  ] as const)("moves %s out of an atomic node selection to the %s boundary", (key, placement) => {
    document.body.innerHTML = "<p>before</p>\n<video></video>\n<p>after</p>"
    const video = document.querySelector("video")!
    $.selectElement(video)
    const event = new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    const index = Array.from(document.body.childNodes).indexOf(video)
    expect(event.defaultPrevented).toBe(true)
    expect($.isElementSelection).toBe(false)
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(placement === "before" ? index : index + 1)
  })
  it.each([
    '<interactive-widget></interactive-widget>',
    '<interactive-widget><p>Private light DOM</p></interactive-widget>',
    '<img src="data:,">', '<picture><img src="data:,"></picture>',
    '<audio><source src="data:,"></audio>', '<video><track></video>',
    '<iframe></iframe>', '<embed>', '<object>Fallback</object>', '<hr>',
    '<input>', '<svg xmlns="http://www.w3.org/2000/svg"><circle r="10"/></svg>',
  ])("extends and shrinks Shift-arrow ranges across %s without moving their anchor", html => {
    for(const [key, reverse, backward] of [
      ["ArrowRight", "ArrowLeft", false], ["ArrowDown", "ArrowUp", false],
      ["ArrowLeft", "ArrowRight", true], ["ArrowUp", "ArrowDown", true],
    ] as const) {
      document.body.innerHTML = html
      const element = document.body.firstElementChild!
      const anchor = backward ? 1 : 0
      $.move(document.body, anchor)
      const press = (key: string) => {
        const event = new KeyboardEvent("keydown", {key, shiftKey: true, bubbles: true, cancelable: true})
        document.dispatchEvent(event)
        return event
      }

      expect(press(key).defaultPrevented).toBe(true)
      document.dispatchEvent(new KeyboardEvent("keyup", {key: "Shift", bubbles: true}))
      document.dispatchEvent(new Event("selectionchange"))
      feature.processSelection()
      expect($.anchor).toBe(document.body)
      expect($.anchorOffset).toBe(anchor)
      expect($.focus).toBe(document.body)
      expect($.focusOffset).toBe(backward ? 0 : 1)
      expect($.isBackwards).toBe(backward)
      expect($.selectedElement).toBe(element)
      expect(hasPresentationState(element, "atomic-range-selected")).toBe(true)
      const overlays = editor.appendix.querySelectorAll('[part~="atomic-selection-overlay"]')
      expect(overlays).toHaveLength(1)
      expect(overlays[0].getRootNode()).toBe(editor.appendix)
      expect(editor.toHTML(true)).not.toContain("◆")

      expect(press(reverse).defaultPrevented).toBe(true)
      expect($.isEmpty).toBe(true)
      expect($.anchorOffset).toBe(anchor)
      expect(hasPresentationState(element, "atomic-range-selected") || hasPresentationState(element, "element-selected")).toBe(false)
      expect(editor.appendix.querySelector('[part~="atomic-selection-overlay"]')).toBeNull()
    }
  })
  it.each([false, true])("grows and shrinks an existing text range across consecutive leaves (backward: %s)", backward => {
    document.body.innerHTML = '<p>before</p><!--keep-->\n<interactive-widget></interactive-widget><video></video>\n<p>after</p>'
    const widget = document.querySelector("interactive-widget")!
    const video = document.querySelector("video")!
    const text = document.querySelectorAll("p")[backward ? 1 : 0].firstChild as Text
    const direction = backward ? "ArrowLeft" : "ArrowRight"
    const reverse = backward ? "ArrowRight" : "ArrowLeft"
    $.selectRange(text, 2, text, backward ? 0 : text.length)
    const press = (key: string) => {
      const event = new KeyboardEvent("keydown", {key, shiftKey: true, bubbles: true, cancelable: true})
      document.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect($.anchor).toBe(text)
      expect($.anchorOffset).toBe(2)
    }

    press(direction)
    expect(hasPresentationState(backward ? video : widget, "atomic-range-selected")).toBe(true)
    expect(hasPresentationState(backward ? widget : video, "atomic-range-selected")).toBe(false)
    press(direction)
    expect(hasPresentationState(widget, "atomic-range-selected")).toBe(true)
    expect(hasPresentationState(video, "atomic-range-selected")).toBe(true)
    press(reverse)
    expect(hasPresentationState(backward ? video : widget, "atomic-range-selected")).toBe(true)
    expect(hasPresentationState(backward ? widget : video, "atomic-range-selected")).toBe(false)
    expect(document.body.innerHTML).toContain("<!--keep-->")
  })
  it("preserves the backward anchor when focusing synchronously refreshes selection", () => {
    document.body.innerHTML = '<interactive-widget></interactive-widget><video></video>'
    $.move(document.body, 2)
    const focus = vi.spyOn(window, "focus").mockImplementation(() => feature.processSelection())
    try {
      for(const key of ["ArrowLeft", "ArrowLeft", "ArrowRight", "ArrowRight"]) {
        document.dispatchEvent(new KeyboardEvent("keydown", {key, shiftKey: true, bubbles: true, cancelable: true}))
        expect($.anchor).toBe(document.body)
        expect($.anchorOffset).toBe(2)
      }
      expect($.isEmpty).toBe(true)
    }
    finally { focus.mockRestore() }
  })
  it.each([
    ["ArrowRight", false, 6], ["ArrowDown", false, 2],
    ["ArrowLeft", true, 0], ["ArrowUp", true, 2],
  ] as const)("extends %s from a neighboring paragraph while keeping its text anchor", (key, backward, offset) => {
    document.body.innerHTML = '<blockquote><p>before</p></blockquote><!--keep--><blockquote><video></video></blockquote><p>after</p>'
    const video = document.querySelector("video")!
    const text = document.querySelectorAll("p")[backward ? 1 : 0].firstChild!
    $.move(text, offset)
    const event = new KeyboardEvent("keydown", {key, shiftKey: true, bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(offset)
    expect($.focus).toBe(video.parentNode)
    expect($.focusOffset).toBe(backward ? 0 : 1)
    expect(hasPresentationState(video, "atomic-range-selected")).toBe(true)
  })
  it.each([false, true])("extends through nested inline and section wrappers (backward: %s)", backward => {
    document.body.innerHTML = '<section><p><b>before</b><span><!--keep--><img src="data:,"></span><i>after</i></p></section>'
    const image = document.querySelector("img")!
    const text = document.querySelector(backward ? "i" : "b")!.firstChild as Text
    $.selectRange(text, 2, text, backward ? 0 : text.length)
    const event = new KeyboardEvent("keydown", {key: backward ? "ArrowLeft" : "ArrowRight", shiftKey: true, bubbles: true, cancelable: true})
    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(2)
    expect($.focus).toBe(image.parentNode)
    expect($.focusOffset).toBe(backward ? 1 : 2)
    expect(hasPresentationState(image, "atomic-range-selected")).toBe(true)
  })
  it("reads replaced leaves from the live DOM and cleans disconnected selection markers", () => {
    document.body.innerHTML = '<interactive-widget></interactive-widget><img src="data:,">'
    const widget = document.querySelector("interactive-widget")!
    const image = document.querySelector("img")!
    $.move(document.body, 2)
    const press = () => document.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowLeft", shiftKey: true, bubbles: true, cancelable: true}))
    press()
    expect(hasPresentationState(image, "atomic-range-selected")).toBe(true)
    const replacement = document.createElement("video")
    widget.replaceWith(replacement)
    press()
    expect(hasPresentationState(replacement, "atomic-range-selected")).toBe(true)
    expect($.anchorOffset).toBe(2)
    image.remove()
    feature.processSelection()
    expect(hasPresentationState(image, "atomic-range-selected")).toBe(false)
    expect($.anchorOffset).toBe(1)
    expect($.focusOffset).toBe(0)
    expect($.isBackwards).toBe(true)
    feature.disable()
    expect(replacement.className).not.toContain("◆")
    expect(editor.appendix.querySelector('[part~="atomic-selection-overlay"]')).toBeNull()
  })
  it.each([
    ["<p>before</p><interactive-widget></interactive-widget>", {shiftKey: true}],
    ["<timeline-widget></timeline-widget>", {shiftKey: true}],
    ["<interactive-widget></interactive-widget>", {shiftKey: true, ctrlKey: true}],
    ["<interactive-widget></interactive-widget>", {shiftKey: true, metaKey: true}],
    ["<interactive-widget></interactive-widget>", {shiftKey: true, altKey: true}],
  ])("leaves native text, contentful widgets, and modified arrows alone (%s, %j)", (html, modifiers) => {
    editor.schema.extendWidgets([{tagName: "timeline-widget", editingConfig: {content: "flow*"}}])
    document.body.innerHTML = html
    const text = document.querySelector("p")?.firstChild
    $.move(text ?? document.body, text ? 2 : 0)
    const event = new KeyboardEvent("keydown", {key: "ArrowRight", ...modifiers, bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  })
  it.each([false, true])("leaves arrow navigation to a capture-selected widget (shift: %s)", shiftKey => {
    const widget = document.createElement("interactive-widget")
    const button = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(button)
    appendToBody(widget)
    pointerClick(button, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    button.focus()
    const event = new KeyboardEvent("keydown", {key: "ArrowRight", shiftKey, bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expect(feature.isCaptureSelection).toBe(true)
    expect(feature.captureSelectedWidget).toBe(widget)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(true)
  })
  it("shows the gap before the first body element on ArrowUp", () => {
    const p = el("p", "hello")
    $.move(p.firstChild!, 0)
    const event = new KeyboardEvent("keydown", {key: "ArrowUp", bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(0)
    expect(hasPresentationState(p, "gap-before-selected")).toBe(true)
  })
  it("moves up from the trailing body gap into the adjacent paragraph", () => {
    document.body.innerHTML = "<p>one one</p><!--keep--><p><span>two</span></p>"
    const second = document.querySelectorAll("p")[1]
    const text = second.querySelector("span")!.firstChild!
    $.selectGap(second, "after")
    feature.processSelection()

    const event = new KeyboardEvent("keydown", {key: "ArrowUp", bubbles: true, cancelable: true})
    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(0)
    expect(editor.toHTML(true)).toContain("<!--keep-->")
    expect(editor.toHTML(true)).not.toContain("◆")
  })
  it("clamps a selection before the body to its start", () => {
    const p = el("p", "hello")
    $.selectRange(document.documentElement, 0)
    feature.processSelection()
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(0)
    expect(hasPresentationState(p, "gap-before-selected")).toBe(true)
  })
  it("clamps a selection after the body to its end", () => {
    el("p", "hello")
    $.selectRange(document.documentElement, document.documentElement.childNodes.length)
    feature.processSelection()
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(document.body.childNodes.length)
  })
  it("keeps select-all selections spanning the document", () => {
    const p = el("p", "hello")
    $.selectRange(document, 0, document, 1)
    feature.processSelection()
    expect($.isEmpty).toBe(false)
    expect($.isGapSelection).toBe(false)
    expect(hasPresentationState(p, "gap-before-selected")).toBe(false)
  })
  it("selects the whole body on Ctrl+A", () => {
    const p = el("p", "hello")
    $.move(p.firstChild!, 2)
    const event = new KeyboardEvent("keydown", {key: "a", ctrlKey: true, bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect($.isEmpty).toBe(false)
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(0)
    expect($.focus).toBe(document.body)
    expect($.focusOffset).toBe(document.body.childNodes.length)
  })
  it.each(["ctrlKey", "metaKey"])("includes floats on %s+A even when the caret is inside a float", modifier => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue(modifier === "metaKey" ? "MacIntel" : "Win32")
    document.body.innerHTML = '<p>before</p><blockquote style="float: left"><p>floating</p><custom-widget style="float: right">nested</custom-widget></blockquote><hr style="float: right"><p>after</p>'
    const float = document.querySelector("blockquote")!, widget = document.querySelector("custom-widget")!
    const text = float.querySelector("p")!.firstChild!
    $.move(text, 2)
    const event = new KeyboardEvent("keydown", {key: "a", [modifier]: true, bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(0)
    expect($.focus).toBe(document.body)
    expect($.focusOffset).toBe(document.body.childNodes.length)
    expect($.includesNode(float)).toBe(true)
    expect($.includesNode(widget)).toBe(true)
    expect($.excludedFlowElements).toEqual([])
    expect((presentationStateElements(document, "flow-excluded")[0] ?? null)).toBeNull()
    expect($.copy().textContent).toBe("beforefloatingnestedafter")
    vi.restoreAllMocks()
  })
})

describe("native wrapper normalization", () => {
  it("unwraps generic layout wrappers while preserving blockquote selection metadata", () => {
    document.body.innerHTML = "<section><article><p>hello</p></article></section><blockquote><p>quoted</p></blockquote>"
    editor.doc.syncFromDOM()

    expect(document.querySelector("section, article")).toBeNull()
    const quote = document.querySelector("blockquote")!
    $.move(quote.querySelector("p")!.firstChild!, 2)
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})
    editor.postSelectionPath()
    const message = postMessage.mock.lastCall?.[0] as {detail: {path: Array<{sections?: Array<{type: string}>}>}}
    expect(message.detail.path.flatMap(item => item.sections ?? []).map(item => item.type)).toContain("blockquote")
    expect(quote.parentElement).toBe(document.body)
  })
})

it("selects a single canvas item from an existing group selection", () => {
  const first = el("p", "first"), second = el("p", "second")
  expect(editor.setDocumentLayout("canvas", "document")).toBe(true)
  $.selectElements([first, second])
  expect(editor.features.transformation.setSpatialGrouping("group")).toBe(true)
  middleClick(second)
  expect($.selectedElements).toEqual([second])
  expect(hasPresentationState(first, "element-selected")).toBe(false)
  expect(hasPresentationState(second, "element-selected")).toBe(true)
  middleClick(second)
  expect($.selectedElements).toEqual([second])
})

describe("divider selection", () => {
  it("selects a clicked divider and cleans up its markers when selection changes", () => {
    document.body.innerHTML = '<p>before</p><hr title="break"><p>after</p>'
    const divider = document.querySelector("hr")!
    const event = new MouseEvent("pointerdown", {bubbles: true, cancelable: true})
    divider.dispatchEvent(event)
    divider.dispatchEvent(new MouseEvent("pointerup", {bubbles: true}))
    divider.dispatchEvent(new MouseEvent("click", {bubbles: true}))

    expect(event.defaultPrevented).toBe(true)
    expect($.selectedElement).toBe(divider)
    expect(hasPresentationState(divider, "element-selected")).toBe(true)
    expect(feature.selectionCaret?.getRootNode()).toBe(editor.appendix)
    expect(editor.toHTML(true)).toContain('<hr title="break">')
    expect(editor.toHTML(true)).not.toContain("◆")

    $.move(document.querySelector("p")!.firstChild!, 1)
    feature.processSelection()
    expect(divider.outerHTML).toBe('<hr title="break">')
  })

  it.each([
    '<p>before</p>\n<!--break-->\n<hr>\n<p>after</p>',
    '<blockquote>before<!--break--><hr>after</blockquote>',
    '<table><tbody><tr><td>before<hr>after</td></tr></tbody></table>',
    '<hr>',
  ])("navigates between both divider gaps and the element in %s", html => {
    document.body.innerHTML = html
    const divider = document.querySelector("hr")!
    const parent = divider.parentNode!
    const index = Array.from(parent.childNodes).indexOf(divider)
    for(const [into, out, placement] of [
      ["ArrowDown", "ArrowUp", "before"],
      ["ArrowRight", "ArrowLeft", "before"],
      ["ArrowUp", "ArrowDown", "after"],
      ["ArrowLeft", "ArrowRight", "after"],
    ] as const) {
      $.selectGap(divider, placement)
      expect(press(into).defaultPrevented).toBe(true)
      expect($.selectedElement, `${into} from the gap ${placement} the divider landed at ${$.anchor?.nodeName}:${$.anchorOffset}`).toBe(divider)
      expect(press(out).defaultPrevented).toBe(true)
      expect($.isGapSelection).toBe(true)
      expect($.anchor).toBe(parent)
      expect($.anchorOffset).toBe(index + (placement === "after" ? 1 : 0))
      expect(hasPresentationState(divider, `gap-${placement}-selected`)).toBe(true)
      expect(hasPresentationState(divider, "element-selected")).toBe(false)
    }
  })

  it.each([
    ["ArrowRight", "before", -1],
    ["ArrowDown", "before", 2],
    ["ArrowLeft", "after", 0],
    ["ArrowUp", "after", 2],
  ] as const)("selects a divider with %s from neighboring text", (key, placement, offset) => {
    document.body.innerHTML = '<p>before</p>\n<!--break--><hr>\n<p>after</p>'
    const divider = document.querySelector("hr")!
    const paragraph = placement === "before" ? divider.previousElementSibling! : divider.nextElementSibling!
    $.move(paragraph.firstChild!, offset)
    expect(press(key).defaultPrevented).toBe(true)
    expect($.selectedElement).toBe(divider)
  })
})
