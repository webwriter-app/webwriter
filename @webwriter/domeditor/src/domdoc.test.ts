// @vitest-environment happy-dom
import {afterEach, describe, expect, it, vi} from "vitest"
import "@testing-library/jest-dom/vitest"
import * as Y from "yjs"
import {messageSync} from "y-websocket"
import * as encoding from "lib0/encoding"
import * as decoding from "lib0/decoding"
import * as syncProtocol from "y-protocols/sync"
import {applyAwarenessUpdate, encodeAwarenessUpdate} from "y-protocols/awareness"
import {SharedDOMDoc, sharedDOMBody} from "./domdoc"
import {collectReferences} from "./document-viewer.js"
import {elementAttributeState} from "./element-attributes"
import {authoredDetailsOpen, hasTemporaryDetailsState} from "./editor-artifacts"
import {$} from "./utility"

const sharedDocs: SharedDOMDoc[] = []

function createShared(html = "", ydoc?: Y.Doc) {
  const root = document.createElement("main")
  root.innerHTML = html
  const shared = new SharedDOMDoc(undefined, undefined, ["contenteditable", "spellcheck"], ["◆"], {
    root,
    ydoc,
  })
  sharedDocs.push(shared)
  return {root, shared}
}

function cloneShared(source: SharedDOMDoc, staleHTML = "") {
  const ydoc = new Y.Doc()
  Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(source.doc), "initial-sync")
  return createShared(staleHTML, ydoc)
}

function createDocumentShared(headHTML = "", bodyHTML = "", language = "", ydoc?: Y.Doc, documentPermalinks = false, ensureAuthoredIds = false) {
  const owner = document.implementation.createHTMLDocument("")
  owner.head.innerHTML = headHTML
  owner.body.innerHTML = bodyHTML
  if(language) owner.documentElement.setAttribute("lang", language)
  const shared = new SharedDOMDoc(undefined, undefined, ["contenteditable", "spellcheck"], ["◆"], {
    root: owner.body,
    ydoc,
    documentPermalinks,
    ensureAuthoredIds,
  })
  sharedDocs.push(shared)
  return {owner, shared}
}

function cloneDocumentShared(source: SharedDOMDoc, staleHead = "", staleLanguage = "") {
  const ydoc = new Y.Doc()
  Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(source.doc), "initial-sync")
  return createDocumentShared(staleHead, "", staleLanguage, ydoc)
}

async function mutationsDelivered() {
  await new Promise<void>(resolve => queueMicrotask(resolve))
  await new Promise<void>(resolve => queueMicrotask(resolve))
}

describe("temporary details disclosure", () => {
  it("preserves open on a namespaced element with the same local name", async () => {
    const {root, shared} = createShared('<svg xmlns="http://www.w3.org/2000/svg"><details open="vector"/></svg>')
    const details = root.querySelector("details")!
    expect(details.namespaceURI).toBe("http://www.w3.org/2000/svg")
    details.setAttribute("open", "changed")
    await mutationsDelivered()
    const mirrored = (shared.body.get(0) as Y.XmlElement).get(0) as Y.XmlElement
    expect(mirrored.getAttribute("open")).toBe("changed")
    expect(details.classList.contains("◆details-temporary-open")).toBe(false)
  })

  it.each([false, true])("keeps native toggles local when the authored default is %s", async defaultOpen => {
    const {root, shared} = createShared(`<details${defaultOpen ? " open" : ""}><summary>Question</summary><p>Answer</p></details>`)
    const details = root.querySelector("details")!
    const mirrored = shared.body.get(0) as Y.XmlElement
    details.open = !defaultOpen
    await mutationsDelivered()

    expect(details.open).toBe(!defaultOpen)
    expect(mirrored.getAttribute("open") !== undefined).toBe(defaultOpen)
    expect(hasTemporaryDetailsState(details)).toBe(true)
    expect(authoredDetailsOpen(details)).toBe(defaultOpen)
    expect(details.className).toBe("")
    expect(elementAttributeState(details, [0]).attributes.open !== undefined).toBe(defaultOpen)

    const copy = cloneShared(shared)
    expect(copy.root.querySelector("details")!.open).toBe(defaultOpen)
    shared.doc.transact(() => mirrored.setAttribute("title", "remote"), "remote-test")
    expect(details.open).toBe(!defaultOpen)

    details.open = defaultOpen
    await mutationsDelivered()
    expect(hasTemporaryDetailsState(details)).toBe(false)
  })

  it.each([false, true])("preserves the authored default %s when a temporarily toggled disclosure moves", defaultOpen => {
    const {root, shared} = createShared(`<details${defaultOpen ? " open" : ""}><summary>Question</summary></details><blockquote></blockquote>`)
    const details = root.querySelector("details")!
    details.open = !defaultOpen
    shared.flushDOMChanges()
    root.querySelector("blockquote")!.append(details)
    shared.flushDOMChanges()

    expect(details.open).toBe(!defaultOpen)
    expect(cloneShared(shared).root.querySelector<HTMLDetailsElement>("blockquote > details")!.open).toBe(defaultOpen)
  })

  it("commits the checkbox default, and remote edits replace an earlier temporary state", async () => {
    const {root, shared} = createShared("<details><summary>Question</summary></details>")
    const details = root.querySelector("details")!
    const mirrored = shared.body.get(0) as Y.XmlElement
    details.open = true
    await mutationsDelivered()
    shared.commitAuthoredDetailsOpen(details, () => details.setAttribute("open", ""))
    expect(mirrored.getAttribute("open") !== undefined).toBe(true)
    expect(hasTemporaryDetailsState(details)).toBe(false)
    shared.undo()
    expect(details.open).toBe(false)
    shared.redo()
    expect(details.open).toBe(true)

    details.open = false
    await mutationsDelivered()
    expect(hasTemporaryDetailsState(details)).toBe(true)
    shared.doc.transact(() => mirrored.removeAttribute("open"), "remote-test")
    expect(details.open).toBe(false)
    expect(hasTemporaryDetailsState(details)).toBe(false)
    expect(elementAttributeState(details, [0]).attributes.open).toBeUndefined()
  })
})

it("restores authored select defaults after a peer reconciliation", () => {
  const {root, shared} = createShared('<select size="1"><option disabled value="disabled">Disabled</option><optgroup disabled><option value="group">Group</option></optgroup><option value="enabled">Enabled</option><option selected value="preferred">Preferred</option></select><select multiple><option selected value="one">One</option><option selected value="two">Two</option><option value="three">Three</option></select>')
  const [single, multiple] = Array.from(root.querySelectorAll("select"))
  // Supply the reflected size property for Happy DOM.
  single.size = 1
  single.options[0].selected = true
  multiple.options[0].selected = true
  multiple.options[1].selected = false
  multiple.options[2].selected = false
  expect(Array.from(single.selectedOptions, option => option.value)).toEqual(["disabled"])
  expect(Array.from(multiple.selectedOptions, option => option.value)).toEqual(["one"])

  const peer = cloneShared(shared)
  const peerSingle = peer.shared.body.get(0) as Y.XmlElement
  const peerMultiple = peer.shared.body.get(1) as Y.XmlElement
  peer.shared.doc.transact(() => {
    ;(peerSingle.get(3) as Y.XmlElement).removeAttribute("selected")
    ;(peerMultiple.get(0) as Y.XmlElement).removeAttribute("selected")
    ;(peerMultiple.get(2) as Y.XmlElement).setAttribute("selected", "")
  }, "peer-client")
  const update = Y.encodeStateAsUpdate(peer.shared.doc, Y.encodeStateVector(shared.doc))
  Y.applyUpdate(shared.doc, update, "remote-peer")

  expect(Array.from(single.selectedOptions, option => option.value)).toEqual(["enabled"])
  expect(Array.from(multiple.selectedOptions, option => option.value)).toEqual(["two", "three"])
})

it("does not reapply identical live selection endpoints and still restores a changed selection", () => {
  const {root, shared} = createShared("<p>Selected text</p>")
  document.body.append(root)
  const text = root.firstChild!.firstChild!, selection = document.getSelection()!
  selection.setBaseAndExtent(text, 2, text, 6)
  shared.updateLocalSelection(selection)
  const write = vi.spyOn(selection, "setBaseAndExtent")
  try {
    shared.writeSelection()
    expect(write).not.toHaveBeenCalled()
    selection.setBaseAndExtent(text, 0, text, 0)
    write.mockClear()
    shared.writeSelection()
    expect(write).toHaveBeenCalledTimes(1)
    expect(selection.anchorNode).toBe(text)
    expect(selection.anchorOffset).toBe(2)
    expect(selection.focusOffset).toBe(6)
    shared.writeSelection()
    expect(write).toHaveBeenCalledTimes(1)
  }
  finally { write.mockRestore(); selection.removeAllRanges(); root.remove() }
})

it("shares generated previews without starting history and still captures simultaneous child edits", async () => {
  const root = document.createElement("main")
  const page = root.appendChild(document.createElement("example-page"))
  const shared = new SharedDOMDoc(undefined, undefined, [], [], {
    root, isDerivedAttribute: (element, name) => element === page && name === "preview",
  })
  sharedDocs.push(shared)
  const peer = cloneShared(shared)
  page.setAttribute("preview", "first")
  await mutationsDelivered()
  Y.applyUpdate(peer.shared.doc, Y.encodeStateAsUpdate(shared.doc), "remote")
  expect(peer.root.firstElementChild!.getAttribute("preview")).toBe("first")
  expect(peer.shared.canUndo).toBe(false)
  expect(shared.canUndo).toBe(false)

  page.append(document.createElement("p"))
  page.setAttribute("preview", "second")
  await mutationsDelivered()
  shared.undo()
  expect(page.childElementCount).toBe(0)
  expect(shared.canUndo).toBe(false)
  shared.redo()
  expect(page.firstElementChild?.localName).toBe("p")
})

it("reconciles derived DOM metadata with its source edit in one undoable change", async () => {
  const root = document.createElement("main")
  root.innerHTML = "<p>First</p>"
  const shared = new SharedDOMDoc(undefined, undefined, [], [], {root, beforeSyncFromDOM: () => {
    const count = String(root.children.length)
    if(root.getAttribute("data-count") !== count) root.setAttribute("data-count", count)
  }})
  sharedDocs.push(shared)
  expect(shared.body.getAttribute("data-count")).toBe("1")
  expect(shared.canUndo).toBe(false)
  root.append(document.createElement("p"))
  await mutationsDelivered()
  expect(shared.body.length).toBe(2)
  expect(shared.body.getAttribute("data-count")).toBe("2")
  shared.undo()
  expect(root.children).toHaveLength(1)
  expect(shared.body.getAttribute("data-count")).toBe("1")
  expect(shared.canUndo).toBe(false)
  shared.redo()
  expect(root.children).toHaveLength(2)
  expect(shared.body.getAttribute("data-count")).toBe("2")
})

describe("undo and redo selections", () => {
  afterEach(() => document.getSelection()!.removeAllRanges())

  function fixture(html = "<p>Hello world</p><p>Elsewhere</p>") {
    const result = createShared(html)
    document.body.append(result.root)
    const selection = document.getSelection()!
    const select = (anchor: Node, offset: number, focus = anchor, end = offset) => {
      selection.setBaseAndExtent(anchor, offset, focus, end)
      result.shared.updateLocalSelection()
    }
    return {...result, selection, select}
  }

  it("restores a backwards deletion range and the final caret despite later navigation", () => {
    const {root, shared, selection, select} = fixture()
    const text = root.firstChild!.firstChild! as Text
    select(text, 11, text, 6)
    text.deleteData(6, 5)
    selection.collapse(text, 6)
    shared.syncFromDOM()
    select(root.lastChild!.firstChild!, 2)
    shared.undo()
    expect(text.data).toBe("Hello world")
    expect(selection.anchorNode).toBe(text)
    expect(selection.anchorOffset).toBe(11)
    expect(selection.focusOffset).toBe(6)
    expect(selection.toString()).toBe("world")
    select(root.lastChild!.firstChild!, 1)
    shared.redo()
    expect(text.data).toBe("Hello ")
    expect(selection.anchorNode).toBe(text)
    expect(selection.anchorOffset).toBe(6)
    expect(selection.isCollapsed).toBe(true)
    shared.undo()
    expect(selection.toString()).toBe("world")
  })

  it("keeps the first selection and the last caret of grouped typing, including pending DOM edits", () => {
    const {root, shared, selection, select} = fixture()
    const text = root.firstChild!.firstChild! as Text
    select(text, 5)
    text.insertData(5, "!")
    selection.collapse(text, 6)
    shared.syncFromDOM()
    text.insertData(6, "?")
    selection.collapse(text, 7)
    // undo() must commit this second edit and its final caret itself.
    shared.undo()
    expect(text.data).toBe("Hello world")
    expect(selection.anchorOffset).toBe(5)
    shared.redo()
    expect(text.data).toBe("Hello!? world")
    expect(selection.anchorOffset).toBe(7)
    expect(shared.canRedo).toBe(false)
    shared.undo()
    expect(shared.canUndo).toBe(false)
  })

  it("remembers a reversed range before the first actual change in a composition", () => {
    const {root, shared, selection, select} = fixture()
    const text = root.firstChild!.firstChild! as Text
    select(text, 4, text, 1)
    const finish = shared.beginUndoGroup({captureInitialSelection: true})
    select(text, 1, text, 4)
    text.replaceData(1, 3, "i")
    selection.collapse(text, 2)
    finish()
    shared.undo()
    expect(selection.toString()).toBe("ell")
    expect([selection.anchorOffset, selection.focusOffset]).toEqual([4, 1])
    shared.redo()
    expect([selection.anchorOffset, selection.focusOffset]).toEqual([2, 2])
  })

  it("records the final group selection after its last DOM edit has already synchronized", () => {
    const {root, shared, selection, select} = fixture()
    const text = root.firstChild!.firstChild! as Text
    select(text, 5)
    const end = shared.beginUndoGroup()
    text.insertData(5, "!")
    selection.collapse(text, 6)
    shared.syncFromDOM()
    select(text, 4, text, 1)
    end()
    // A later group without edits must not replace the previous history item.
    const endEmpty = shared.beginUndoGroup()
    select(root.lastChild!.firstChild!, 2)
    endEmpty()
    for(let repeat = 0; repeat < 2; repeat++) {
      shared.undo()
      expect(text.data).toBe("Hello world")
      expect(selection.anchorNode).toBe(text)
      expect(selection.anchorOffset).toBe(5)
      shared.redo()
      expect(text.data).toBe("Hello! world")
      expect(selection.toString()).toBe("ell")
      expect(selection.anchorOffset).toBe(4)
      expect(selection.focusOffset).toBe(1)
    }
  })

  it("restores deleted custom elements and comments without rebuilding unrelated content", () => {
    const {root, shared, selection, select} = fixture('<section><!--keep--><unknown-history-widget arbitrary="yes"></unknown-history-widget><em>Keep</em></section>')
    const section = root.firstChild!, retained = section.lastChild!
    select(section, 1, section, 2)
    section.childNodes[1].remove()
    selection.collapse(section, 1)
    shared.syncFromDOM()
    shared.undo()
    expect(section.childNodes[1]).toBeInstanceOf(Element)
    expect((section.childNodes[1] as Element).localName).toBe("unknown-history-widget")
    expect(selection.anchorNode).toBe(section)
    expect(selection.anchorOffset).toBe(1)
    expect(selection.focusOffset).toBe(2)
    expect(section.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
    expect(section.lastChild).toBe(retained)
    shared.redo()
    expect(selection.isCollapsed).toBe(true)
    expect(selection.anchorOffset).toBe(1)
    expect(root.innerHTML).toBe("<section><!--keep--><em>Keep</em></section>")
  })

  it("maps history endpoints through remote text insertion without revealing remote updates", () => {
    const {root, shared, selection, select} = fixture()
    const text = root.firstChild!.firstChild! as Text
    const reveal = vi.fn()
    shared.observeHistorySelection(reveal)
    select(text, 6, text, 11)
    text.deleteData(6, 5)
    selection.collapse(text, 6)
    shared.syncFromDOM()
    const peer = cloneShared(shared)
    const remoteText = (peer.shared.body.get(0) as Y.XmlElement).get(0) as Y.XmlText
    remoteText.insert(0, "Remote ")
    Y.applyUpdate(shared.doc, Y.encodeStateAsUpdate(peer.shared.doc), "remote-client")
    expect(reveal).not.toHaveBeenCalled()
    select(root.lastChild!.firstChild!, 0)
    shared.undo()
    expect(text.data).toBe("Remote Hello world")
    expect(selection.toString()).toBe("world")
    expect(selection.anchorOffset).toBe(13)
    expect(reveal).toHaveBeenCalledOnce()
    shared.redo()
    expect(text.data).toBe("Remote Hello ")
    expect(selection.anchorOffset).toBe(13)
    expect(selection.isCollapsed).toBe(true)
  })

  it("resolves selection endpoints inside a restored subtree across repeated undo and redo", () => {
    const {root, shared, selection, select} = fixture("<section><p>Restore me</p><!--keep--></section>")
    const section = root.firstElementChild!, paragraph = section.firstElementChild!
    select(paragraph.firstChild!, 0, paragraph.firstChild!, 7)
    paragraph.remove()
    selection.collapse(section, 0)
    shared.syncFromDOM()
    for(let repeat = 0; repeat < 2; repeat++) {
      shared.undo()
      expect(selection.toString()).toBe("Restore")
      expect(selection.anchorNode).toBe(section.firstChild!.firstChild)
      shared.redo()
      expect(selection.isCollapsed).toBe(true)
      expect(selection.anchorNode).toBe(section)
      expect(selection.anchorOffset).toBe(0)
    }
  })

  it("safely skips endpoints in a remotely removed container and does not reveal empty history", () => {
    const {root, shared, selection, select} = fixture()
    const text = root.firstChild!.firstChild! as Text
    select(text, 5)
    text.insertData(5, "!")
    selection.collapse(text, 6)
    shared.syncFromDOM()
    const reveal = vi.fn()
    shared.observeHistorySelection(reveal)
    shared.doc.transact(() => shared.body.delete(0, 1), "remote-client")
    select(root.lastChild!.firstChild!, 2)
    expect(() => shared.undo()).not.toThrow()
    expect(selection.anchorNode).toBe(root.lastChild!.firstChild)
    expect(selection.anchorOffset).toBe(2)
    expect(reveal).not.toHaveBeenCalled()
    shared.undo()
    shared.redo()
    expect(reveal).not.toHaveBeenCalled()
  })

  it("restores disjoint layout selections and keeps history metadata out of the shared DOM", () => {
    document.body.innerHTML = "<p>first</p><p>middle</p><p>last</p>"
    document.body.className = "ww-canvas"
    const shared = new SharedDOMDoc(undefined, undefined, [], ["◆"])
    sharedDocs.push(shared)
    const [first, middle, last] = Array.from(document.body.children)
    $.selectElements([first, last])
    shared.updateLocalSelection()
    $.delete()
    shared.syncFromDOM()
    shared.undo()
    expect($.selectedElements.map(element => element.textContent)).toEqual(["first", "last"])
    expect(document.body.children[1]).toBe(middle)
    expect(shared.body.toString()).not.toContain("history-selection")
    expect(shared.awareness.getLocalState()!.selection.ranges).toHaveLength(2)
    shared.redo()
    expect(document.body.innerHTML).toBe("<p>middle</p>")
  })
})

describe("concurrent minimum-content repairs", () => {
  it.each([1, 2])("converges nested widget repairs without dropping its minimum of %i children", minimum => {
    const makePeer = (ydoc?: Y.Doc) => {
      const root = document.createElement("main")
      root.innerHTML = '<prompt-widget id="prompt"><p>Last authored paragraph</p></prompt-widget>'
      const shared = new SharedDOMDoc(undefined, undefined, [], [], {root, ydoc,
        canRemoveMinimumContentRepair: element => element.parentElement?.localName === "prompt-widget"
          && element.parentElement.children.length > minimum,
      })
      sharedDocs.push(shared)
      return {root, shared}
    }
    const first = makePeer()
    const ydoc = new Y.Doc()
    Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(first.shared.doc), "initial-sync")
    const second = makePeer(ydoc)
    for(const peer of [first, second]) {
      const prompt = peer.root.firstElementChild!
      prompt.replaceChildren()
      peer.shared.syncFromDOM()
      for(let index = 0; index < minimum; index++) {
        const paragraph = document.createElement("p")
        prompt.append(paragraph)
        peer.shared.markMinimumContentRepair(paragraph)
      }
      peer.shared.syncFromDOM()
    }
    const left = Y.encodeStateAsUpdate(first.shared.doc)
    const right = Y.encodeStateAsUpdate(second.shared.doc)
    Y.applyUpdate(first.shared.doc, right, "remote")
    Y.applyUpdate(second.shared.doc, left, "remote")
    Y.applyUpdate(first.shared.doc, Y.encodeStateAsUpdate(second.shared.doc), "remote")
    Y.applyUpdate(second.shared.doc, Y.encodeStateAsUpdate(first.shared.doc), "remote")
    expect(first.root.querySelectorAll("prompt-widget > p")).toHaveLength(minimum)
    expect(second.root.innerHTML).toBe(first.root.innerHTML)
    expect(first.root.innerHTML).not.toContain("__domeditor_minimum_repair")
  })

  function repair(peer: ReturnType<typeof createShared>) {
    peer.root.replaceChildren()
    peer.shared.syncFromDOM()
    const paragraph = document.createElement("p")
    peer.root.append(paragraph)
    peer.shared.markMinimumContentRepair(paragraph)
    peer.shared.syncFromDOM()
    return paragraph
  }

  it("converges concurrent repairs without putting provenance in the authored DOM", () => {
    const first = createShared("<p>Last</p>")
    const second = cloneShared(first.shared)
    repair(first)
    repair(second)
    const left = Y.encodeStateAsUpdate(first.shared.doc)
    const right = Y.encodeStateAsUpdate(second.shared.doc)
    Y.applyUpdate(first.shared.doc, right, "remote")
    Y.applyUpdate(second.shared.doc, left, "remote")
    Y.applyUpdate(first.shared.doc, Y.encodeStateAsUpdate(second.shared.doc), "remote")
    Y.applyUpdate(second.shared.doc, Y.encodeStateAsUpdate(first.shared.doc), "remote")
    expect(first.root.innerHTML).toBe("<p></p>")
    expect(second.root.innerHTML).toBe(first.root.innerHTML)
    expect(cloneShared(first.shared).root.innerHTML).toBe("<p></p>")
  })

  it.each(["text", "attributes", "comments", "custom-element"])("retains an edited repair and authored empty paragraphs: %s", edit => {
    const first = createShared("<p>Last</p>")
    const second = cloneShared(first.shared)
    const paragraph = repair(first)
    repair(second)
    if(edit === "text") paragraph.textContent = "Keep"
    if(edit === "attributes") paragraph.setAttribute("data-authored", "keep")
    if(edit === "comments") paragraph.append(document.createComment("keep"))
    if(edit === "custom-element") paragraph.append(document.createElement("repair-widget"))
    const authored = document.createElement("p")
    first.root.append(authored)
    first.shared.syncFromDOM()
    const left = Y.encodeStateAsUpdate(first.shared.doc)
    Y.applyUpdate(first.shared.doc, Y.encodeStateAsUpdate(second.shared.doc), "remote")
    Y.applyUpdate(second.shared.doc, left, "remote")
    expect(first.root.querySelectorAll("p")).toHaveLength(3)
    expect(second.root.innerHTML).toBe(first.root.innerHTML)
    expect(first.root.contains(paragraph)).toBe(true)
    expect(first.root.contains(authored)).toBe(true)
    expect(first.root.innerHTML).not.toContain("__domeditor_minimum_repair")
  })

  it("ends provenance on an edit even when the paragraph later becomes empty again", () => {
    const first = createShared("<p>Last</p>")
    const second = cloneShared(first.shared)
    const paragraph = repair(first)
    repair(second)
    paragraph.textContent = "Typed"
    first.shared.syncFromDOM()
    paragraph.textContent = ""
    first.shared.syncFromDOM()
    Y.applyUpdate(first.shared.doc, Y.encodeStateAsUpdate(second.shared.doc), "remote")
    expect(first.root.children).toHaveLength(2)
    expect(first.root.contains(paragraph)).toBe(true)
  })

  it("ends repair provenance when a widget adopts generated paragraphs", () => {
    const first = createShared("<p>Last</p>")
    const second = cloneShared(first.shared)
    repair(first)
    repair(second)
    Y.applyUpdate(first.shared.doc, Y.encodeStateAsUpdate(second.shared.doc), "remote")
    const paragraph = first.root.firstElementChild!
    const widget = document.createElement("repair-widget")
    first.root.append(widget)
    widget.append(paragraph)
    first.shared.syncFromDOM()
    const another = document.createElement("p")
    first.root.append(another)
    first.shared.markMinimumContentRepair(another)
    first.shared.syncFromDOM()
    widget.append(another)
    first.shared.syncFromDOM()
    expect(widget.innerHTML).toBe("<p></p><p></p>")
    expect(cloneShared(first.shared).root.querySelector("repair-widget")!.innerHTML).toBe(widget.innerHTML)
  })
})

afterEach(() => {
  sharedDocs.splice(0).reverse().forEach(shared => shared.destroy())
  document.body.replaceChildren()
  document.body.removeAttribute("class")
  vi.restoreAllMocks()
})

describe("authored presentation identities", () => {
  it("shares a figure ID and its new caption in a single undo step", async () => {
    const {owner, shared} = createDocumentShared("", '<dialog id="authored"></dialog><figure><img alt="Diagram"></figure>', "", undefined, false, true)
    const peer = cloneDocumentShared(shared)
    const figure = owner.querySelector("figure")!
    const peerFigure = peer.owner.querySelector("figure")!
    const syncPeer = () => Y.applyUpdate(peer.shared.doc, Y.encodeStateAsUpdate(shared.doc), "remote")
    expect(figure.id).toBe("")
    figure.insertAdjacentHTML("beforeend", "<figcaption>Diagram</figcaption>")
    await mutationsDelivered()

    const id = figure.id
    expect(id).toBeTruthy()
    syncPeer()
    expect(peerFigure.id).toBe(id)
    expect(peerFigure.querySelector("figcaption")?.textContent).toBe("Diagram")
    expect(peer.shared.canUndo).toBe(false)

    shared.undo()
    syncPeer()
    expect(figure.id).toBe("")
    expect(peerFigure.id).toBe("")
    expect(peerFigure.querySelector("figcaption")).toBeNull()
    expect(shared.canUndo).toBe(false)

    shared.redo()
    syncPeer()
    expect(figure.id).toBe(id)
    expect(peerFigure.id).toBe(id)
    expect(peerFigure.querySelector("figcaption")?.textContent).toBe("Diagram")
    expect(peer.owner.querySelector("dialog")?.id).toBe("authored")
  })

  it("derives IDs for imports and older collaborators and mirrors them to a live reader", () => {
    const author = createDocumentShared("", '<dialog></dialog>', "", undefined, false, true)
    const oldClient = cloneDocumentShared(author.shared)
    expect(author.owner.querySelector("dialog")?.id).toBeTruthy()
    oldClient.owner.body.insertAdjacentHTML("beforeend", '<svg><rect width="10"/></svg>')
    oldClient.shared.syncFromDOM()
    Y.applyUpdate(author.shared.doc, Y.encodeStateAsUpdate(oldClient.shared.doc), "remote")
    const id = author.owner.querySelector("rect")?.id
    expect(id).toBeTruthy()
    expect(author.shared.body.toString()).toContain(id)
    const reader = cloneDocumentShared(author.shared)
    expect(reader.owner.querySelector("rect")?.id).toBe(id)
    expect(reader.owner.querySelector("rect")?.getAttribute("class")).toBeNull()
  })
})

describe("content-derived document permalinks", () => {
  it("shares a batch of cell widths without scanning IDs and still derives a changed caption", async () => {
    const {owner, shared} = createDocumentShared("", '<table><caption>Results</caption><tbody><tr><td style="color: red">A</td></tr><tr><td>B</td></tr></tbody></table>', "", undefined, true)
    const table = owner.body.querySelector("table")!
    const cells = Array.from(table.querySelectorAll("td"))
    const selectors = vi.spyOn(owner, "querySelectorAll")
    for(const cell of cells) cell.style.width = "140px"
    shared.syncFromDOM()
    await mutationsDelivered()
    expect(selectors).not.toHaveBeenCalledWith("[id]")
    const peer = cloneDocumentShared(shared)
    expect(peer.owner.body.querySelectorAll('td[style*="140px"]')).toHaveLength(2)
    expect(peer.owner.body.querySelector("td")!.style.color).toBe("red")

    cells[1].removeAttribute("style")
    shared.syncFromDOM()
    expect(selectors).not.toHaveBeenCalledWith("[id]")
    Y.applyUpdate(peer.shared.doc, Y.encodeStateAsUpdate(shared.doc), "remote")
    expect(peer.owner.body.querySelectorAll('td[style*="140px"]')).toHaveLength(1)

    cells[0].style.width = "160px"
    table.caption!.firstChild!.textContent = "Updated results"
    shared.syncFromDOM()
    Y.applyUpdate(peer.shared.doc, Y.encodeStateAsUpdate(shared.doc), "remote")
    expect(selectors).toHaveBeenCalledWith("[id]")
    expect(peer.owner.body.querySelector("table")!.id).toBe("updated-results")
    expect(peer.owner.body.querySelector("td")!.style.width).toBe("160px")
  })

  it("renders remote paragraph text without inspecting unrelated subtrees", () => {
    const {owner, shared} = createDocumentShared("", '<p>Before</p><section><h2>Unrelated</h2><test-widget arbitrary="keep"></test-widget><!--keep--></section>', "", undefined, true)
    const section = owner.body.querySelector("section")!
    const attributes = vi.spyOn(section, "attributes", "get")
    const before = section.outerHTML
    const paragraph = sharedDOMBody(shared.doc).get(0) as Y.XmlElement
    const text = paragraph.get(0) as Y.XmlText
    shared.doc.transact(() => { text.delete(0, text.length); text.insert(0, "After") }, "remote")
    expect(owner.body.querySelector("p")!.textContent).toBe("After")
    expect(attributes).not.toHaveBeenCalled()
    expect(owner.body.querySelector("section")).toBe(section)
    expect(section.outerHTML).toBe(before)
  })

  it("assigns readable IDs without touching authored IDs, widgets or irregular nesting", () => {
    const {owner} = createDocumentShared("", '<!--keep--><h1>Technical <em>summary</em></h1><section><h2>Technical summary</h2></section><h3 id="authored">Keep</h3><figure><img><figcaption>Café &amp; tea</figcaption></figure><table><caption>Results</caption><tbody><tr><td>Cell</td></tr></tbody></table><test-widget><h2>Private</h2></test-widget><h4 is="special-heading">Private</h4>', "", undefined, true)
    expect(Array.from(owner.body.querySelectorAll("h1, h2, h3, figure, table")).map(element => element.id))
      .toEqual(["technical-summary", "technical-summary-2", "authored", "cafe-tea", "results", ""])
    expect(owner.body.querySelector("h4")!.id).toBe("")
    expect(owner.body.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
    expect(owner.head.querySelectorAll('meta[name="webwriter-generated-id"]')).toHaveLength(4)
    expect(owner.body.innerHTML).not.toContain("◆")
  })

  it("includes text, slug and ownership in one update and undo/redo item", async () => {
    const {owner, shared} = createDocumentShared("", "<h1>Technical summary</h1>", "", undefined, true)
    const heading = owner.body.firstElementChild!
    const updates = vi.fn()
    shared.doc.on("update", updates)
    heading.firstChild!.textContent = "Implementation notes"
    await mutationsDelivered()
    expect(heading.id).toBe("implementation-notes")
    expect(updates).toHaveBeenCalledTimes(1)
    expect(owner.head.querySelector("meta")!.content).toBe("implementation-notes")
    shared.undo()
    expect(heading.textContent).toBe("Technical summary")
    expect(heading.id).toBe("technical-summary")
    expect(owner.head.querySelector("meta")!.content).toBe("technical-summary")
    shared.redo()
    expect(heading.textContent).toBe("Implementation notes")
    expect(heading.id).toBe("implementation-notes")
  })

  it("retains generated ownership after HTML reload and relinquishes it for a manually changed ID", () => {
    const left = createDocumentShared("", "<h1>First</h1>", "", undefined, true)
    const reopened = createDocumentShared(left.owner.head.innerHTML, left.owner.body.innerHTML, "", undefined, true)
    const heading = reopened.owner.body.firstElementChild!
    heading.textContent = "Second"
    reopened.shared.syncFromDOM()
    expect(heading.id).toBe("second")
    heading.id = "my-bookmark"
    reopened.shared.syncFromDOM()
    heading.textContent = "Third"
    reopened.shared.syncFromDOM()
    expect(heading.id).toBe("my-bookmark")
    expect(reopened.owner.head.querySelector('meta[name="webwriter-generated-id"]')).toBeNull()
  })

  it("preserves unrelated suffixes and reserves IDs outside the edited content", () => {
    const {owner, shared} = createDocumentShared('<meta id="taken">', '<h1>Same</h1><h2>Same</h2><h3>Other</h3>', "", undefined, true)
    owner.body.querySelector("h1")!.textContent = "Taken"
    shared.syncFromDOM()
    expect(owner.body.querySelector("h1")!.id).toBe("taken-2")
    expect(owner.body.querySelector("h2")!.id).toBe("same-2")
    expect(owner.body.querySelector("h3")!.id).toBe("other")
  })

  it("applies paired remote edits without another update and restores them on remote undo", () => {
    const left = createDocumentShared("", "<h1>First</h1>", "", undefined, true)
    const ydoc = new Y.Doc()
    Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(left.shared.doc))
    const right = createDocumentShared("", "", "", ydoc, true)
    const updates = vi.fn()
    right.shared.doc.on("update", updates)
    left.owner.body.firstElementChild!.textContent = "Second"
    left.shared.syncFromDOM()
    Y.applyUpdate(right.shared.doc, Y.encodeStateAsUpdate(left.shared.doc), "remote")
    expect(right.owner.body.firstElementChild!.id).toBe("second")
    expect(updates).toHaveBeenCalledTimes(1)
    left.shared.undo()
    Y.applyUpdate(right.shared.doc, Y.encodeStateAsUpdate(left.shared.doc), "remote")
    expect(right.owner.body.firstElementChild!.id).toBe("first")
    expect(right.owner.body.firstElementChild!.textContent).toBe("First")
  })

  it("leaves canvas, slides and custom document templates alone", () => {
    for(const html of ['<custom-doc role="document"><h1>Private</h1></custom-doc>', '<h1>Canvas</h1>']) {
      const {owner, shared} = createDocumentShared("", html)
      owner.body.className = "ww-canvas"
      shared.syncFromDOM()
      const ydoc = new Y.Doc()
      Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(shared.doc))
      const next = createDocumentShared("", "", "", ydoc, true)
      next.shared.syncFromDOM()
      expect(next.owner.body.querySelector("h1")!.id).toBe("")
    }
  })

  it("resolves concurrent duplicate slugs deterministically without losing text", () => {
    const left = createDocumentShared("", "<h1>Left</h1><h2>Right</h2>", "", undefined, true)
    const ydoc = new Y.Doc()
    Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(left.shared.doc))
    const right = createDocumentShared("", "", "", ydoc, true)
    left.owner.body.querySelector("h1")!.textContent = "Same"
    right.owner.body.querySelector("h2")!.textContent = "Same"
    left.shared.syncFromDOM(); right.shared.syncFromDOM()
    const leftUpdate = Y.encodeStateAsUpdate(left.shared.doc)
    const rightUpdate = Y.encodeStateAsUpdate(right.shared.doc)
    Y.applyUpdate(left.shared.doc, rightUpdate, "remote")
    Y.applyUpdate(right.shared.doc, leftUpdate, "remote")
    for(let round = 0; round < 3; round++) {
      Y.applyUpdate(left.shared.doc, Y.encodeStateAsUpdate(right.shared.doc), "remote")
      Y.applyUpdate(right.shared.doc, Y.encodeStateAsUpdate(left.shared.doc), "remote")
    }
    expect(Array.from(left.owner.body.children).map(element => element.id).sort()).toEqual(["same", "same-2"])
    expect(right.owner.body.innerHTML).toBe(left.owner.body.innerHTML)
    expect(Array.from(right.owner.body.children).map(element => element.textContent)).toEqual(["Same", "Same"])
  })

  it("updates caption slugs and removes ownership on deletion in the same undoable change", () => {
    const {owner, shared} = createDocumentShared("", '<figure><img><figcaption>Before</figcaption></figure>', "", undefined, true)
    const figure = owner.body.firstElementChild!
    owner.body.querySelector("figcaption")!.firstChild!.textContent = "After"
    shared.syncFromDOM()
    expect(figure.id).toBe("after")
    shared.stopCapturing()
    figure.remove()
    shared.syncFromDOM()
    expect(owner.head.querySelector('meta[name="webwriter-generated-id"]')).toBeNull()
    shared.undo()
    expect(owner.body.firstElementChild!.id).toBe("after")
    expect(owner.head.querySelector("meta")!.content).toBe("after")
  })
})

describe("SharedDOMDoc initialization", () => {
  it("gives independent documents distinct IDs and preserves them on remote clones", () => {
    const left = createDocumentShared("", "<p>Left</p>")
    const right = createDocumentShared("", "<p>Right</p>")
    const id = left.owner.documentElement.id
    expect(id).toMatch(/^ww[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(right.owner.documentElement.id).not.toBe(id)
    const clone = cloneDocumentShared(left.shared)
    expect(clone.owner.documentElement.id).toBe(id)
    expect(clone.shared.widgetData.documentId).toBe(id)
  })

  it("elects one document ID when independent clients merge", () => {
    const left = createDocumentShared("", "<p>Same</p>")
    const right = createDocumentShared("", "<p>Same</p>")
    const ids = [left.owner.documentElement.id, right.owner.documentElement.id]
    const leftUpdate = Y.encodeStateAsUpdate(left.shared.doc)
    const rightUpdate = Y.encodeStateAsUpdate(right.shared.doc)
    Y.applyUpdate(left.shared.doc, rightUpdate, "remote")
    Y.applyUpdate(right.shared.doc, leftUpdate, "remote")
    expect(ids).toContain(left.owner.documentElement.id)
    expect(right.owner.documentElement.id).toBe(left.owner.documentElement.id)
    expect(left.shared.widgetData.documentId).toBe(left.owner.documentElement.id)
    expect(right.shared.widgetData.documentId).toBe(left.owner.documentElement.id)
  })

  it("assigns a document ID after joining a legacy room without one", () => {
    const legacy = new Y.Doc()
    try {
      legacy.getMap("domeditor").set("initialized", true)
      legacy.getMap("domeditor").set("root-attributes-initialized", true)
      legacy.getXmlElement("body").push([new Y.XmlElement("p")])
      const owner = document.implementation.createHTMLDocument("")
      const joining = new SharedDOMDoc("ws://localhost:1234", "legacy-document-id", [], ["◆"], {root: owner.body, connect: false})
      sharedDocs.push(joining)
      Y.applyUpdate(joining.doc, Y.encodeStateAsUpdate(legacy), "room-sync")
      joining.provider!.emit("sync", [true])
      expect(owner.documentElement.id).toMatch(/^ww[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
      expect(cloneDocumentShared(joining).owner.documentElement.id).toBe(owner.documentElement.id)
    }
    finally {
      legacy.destroy()
    }
  })

  it.each([false, true])("keeps DOM edits and history after disconnecting collaboration (initial sync: %s)", synced => {
    const owner = document.implementation.createHTMLDocument("")
    owner.body.innerHTML = '<p title="keep">Before</p><!--keep-->'
    const shared = new SharedDOMDoc("ws://localhost:1234", "disconnect-room", [], ["◆"], {root: owner.body, connect: false})
    sharedDocs.push(shared)
    if(synced) shared.provider!.emit("sync", [true])
    const paragraph = owner.querySelector("p")!
    const disconnect = vi.spyOn(shared.provider!, "disconnect")
    shared.provider!.shouldConnect = true
    shared.disconnectCollaboration()
    expect(disconnect).toHaveBeenCalledOnce()
    expect(shared.provider!.shouldConnect).toBe(false)
    expect(shared.connectionStatus).toBe("disconnected")
    expect(owner.querySelector("p")).toBe(paragraph)
    expect(paragraph.getAttribute("title")).toBe("keep")
    shared.stopCapturing()
    paragraph.textContent = "After"
    shared.syncFromDOM()
    expect(shared.body.toString()).toContain("After")
    shared.undo()
    expect(paragraph.textContent).toBe("Before")
    shared.redo()
    expect(paragraph.textContent).toBe("After")
    expect(owner.body.innerHTML).toContain("<!--keep-->")
  })

  it("waits for a successful provider sync before seeding a legacy room", () => {
    const owner = document.implementation.createHTMLDocument("")
    const joining = new SharedDOMDoc("ws://localhost:1234", "legacy-room", [], ["◆"], {root: owner.body, connect: false})
    sharedDocs.push(joining)

    joining.provider!.emit("sync", [false])
    expect(sharedDOMBody(joining.doc).length).toBe(0)
    expect(joining.doc.getMap("domeditor").get("initialized")).toBeUndefined()

    joining.provider!.emit("sync", [true])
    expect(owner.documentElement.id).toMatch(/^ww[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(joining.doc.getMap("domeditor").get("initialized")).toBe(true)
  })

  it("ignores duplicate provider sync callbacks after the room is initialized", () => {
    const owner = document.implementation.createHTMLDocument("")
    owner.body.innerHTML = "<p>placeholder</p>"
    const joining = new SharedDOMDoc("ws://localhost:1234", "sync-callback-room", [], ["◆"], {root: owner.body, connect: false})
    sharedDocs.push(joining)
    const room = createShared("<article>room content</article>")
    Y.applyUpdate(joining.doc, Y.encodeStateAsUpdate(room.shared.doc), "room-sync")

    joining.provider!.emit("sync", [true])
    expect(owner.body.innerHTML).toBe("<article>room content</article>")
    owner.body.firstElementChild!.textContent = "local edit after sync"
    joining.syncFromDOM()
    const stateAfterFirstSync = Y.encodeStateAsUpdate(joining.doc)

    joining.provider!.emit("sync", [false])
    joining.provider!.emit("sync", [true])

    expect(owner.body.innerHTML).toBe("<article>local edit after sync</article>")
    expect(joining.body.toString()).toContain("local edit after sync")
    expect(Y.encodeStateAsUpdate(joining.doc)).toEqual(stateAfterFirstSync)
  })

  it.each(["<p></p>", "<p>same</p>"])("elects one initial tree when independent clients merge %s", html => {
    const left = createShared(html)
    const right = createShared(html)
    const leftUpdate = Y.encodeStateAsUpdate(left.shared.doc)
    const rightUpdate = Y.encodeStateAsUpdate(right.shared.doc)
    Y.applyUpdate(left.shared.doc, rightUpdate, "remote")
    Y.applyUpdate(right.shared.doc, leftUpdate, "remote")
    expect(left.root.innerHTML).toBe(html)
    expect(right.root.innerHTML).toBe(html)
    left.root.firstChild!.textContent = "edited after initialization"
    left.shared.syncFromDOM()
    Y.applyUpdate(right.shared.doc, Y.encodeStateAsUpdate(left.shared.doc), "remote")
    expect(right.root.innerHTML).toBe(left.root.innerHTML)
    left.shared.undo()
    expect(left.root.innerHTML).toBe(html)
  })

  it("uses an existing room snapshot before initializing its local placeholder", () => {
    const existing = createShared("<article>already authored</article>")
    const root = document.createElement("main")
    root.innerHTML = "<p>stale local placeholder</p>"
    const joining = new SharedDOMDoc("ws://localhost:1234", "existing-room", [], ["◆"], {root, connect: false})
    sharedDocs.push(joining)
    expect(sharedDOMBody(joining.doc).length).toBe(0)
    Y.applyUpdate(joining.doc, Y.encodeStateAsUpdate(existing.shared.doc), "room-sync")
    joining.provider!.emit("sync", [true])
    expect(root.innerHTML).toBe("<article>already authored</article>")
    expect(joining.body.length).toBe(1)
  })

  it("retains compatibility with legacy top-level DOM snapshots", () => {
    const legacy = new Y.Doc()
    const body = legacy.getXmlElement("body")
    const paragraph = new Y.XmlElement("p")
    paragraph.insert(0, [new Y.XmlText("legacy")])
    body.insert(0, [paragraph])
    const {root, shared} = createShared("<p>placeholder</p>", legacy)
    expect(shared.body).toBe(body)
    expect(root.innerHTML).toBe("<p>legacy</p>")
    expect(legacy.getMap("domeditor").has("document")).toBe(false)
  })

  it("preserves qualified element names and reserved authored attributes", async () => {
    const {root, shared} = createShared()
    const element = document.createElementNS("urn:example", "example:item")
    element.setAttribute("__domeditor_qualified_name", "authored")
    element.textContent = "content"
    root.append(element)
    await mutationsDelivered()
    const peer = cloneShared(shared)
    const copy = peer.root.firstElementChild!
    expect(copy.prefix).toBe("example")
    expect(copy.localName).toBe("item")
    expect(copy.namespaceURI).toBe("urn:example")
    expect(copy.getAttribute("__domeditor_qualified_name")).toBe("authored")
    shared.undo()
    expect(root.children).toHaveLength(0)
    shared.redo()
    expect(root.firstElementChild!.prefix).toBe("example")
  })

  it("limits a text or attribute edit to affected nodes in a wide document", async () => {
    const {root, shared} = createShared('<p class="authored">text</p>'.repeat(1000))
    const unrelated = shared.body.get(999) as Y.XmlElement
    const children = vi.spyOn(unrelated, "toArray")
    const attributes = vi.spyOn(unrelated, "getAttributes")
    const domAttributes = vi.spyOn(root.lastElementChild!, "setAttribute")
    root.firstChild!.firstChild!.textContent = "typed"
    await mutationsDelivered()
    expect(shared.body.firstChild!.toString()).toContain("typed")
    shared.doc.transact(() => shared.body.setAttribute("title", "remote title"), "remote-client")
    expect(root.title).toBe("remote title")
    expect(children).not.toHaveBeenCalled()
    expect(attributes).not.toHaveBeenCalled()
    expect(domAttributes).not.toHaveBeenCalled()
  })

  it("keeps pending DOM edits when an unrelated remote update arrives in the same task", () => {
    const local = createShared('<p class="authored">before</p>')
    const remote = cloneShared(local.shared)
    remote.root.title = "remote title"
    remote.shared.syncFromDOM()
    local.root.firstElementChild!.textContent = "pending local content"
    Y.applyUpdate(local.shared.doc, Y.encodeStateAsUpdate(remote.shared.doc), "remote-client")
    expect(local.root.innerHTML).toBe('<p class="authored">pending local content</p>')
    expect(local.root.title).toBe("remote title")
    Y.applyUpdate(remote.shared.doc, Y.encodeStateAsUpdate(local.shared.doc), "remote-client")
    expect(remote.root.innerHTML).toBe(local.root.innerHTML)
  })

  it("preserves mixed authored DOM and unaffected node identity through reconciliation", async () => {
    const {root, shared} = createShared('<!--lead--><section><p data-x="">alpha <em>beta</em></p><custom-card><svg viewBox="0 0 2 2"><circle cx="1"></circle></svg></custom-card><template><b>kept</b></template></section><aside>stable</aside>')
    const aside = root.lastElementChild!
    const section = root.firstElementChild!
    const paragraph = section.querySelector("p")!
    paragraph.querySelector("em")!.textContent = "changed"
    paragraph.classList.add("◆text-selected", "authored")
    await mutationsDelivered()

    const peer = cloneShared(shared)
    expect(peer.root.innerHTML).toBe('<!--lead--><section><p data-x="" class="authored">alpha <em>changed</em></p><custom-card><svg viewBox="0 0 2 2"><circle cx="1"></circle></svg></custom-card><template><b>kept</b></template></section><aside>stable</aside>')
    expect(root.lastElementChild).toBe(aside)
    expect(root.querySelector("custom-card svg circle")).toBeTruthy()
    expect(shared.body.toString()).not.toContain("◆text-selected")
    expect(shared.body.toString()).not.toContain("◆")
  })

  it.each(["left-first", "right-first"] as const)("converges across %s observer delivery with duplicates and preserves remote edits on redo", async order => {
    const left = createShared('<p id="first">start</p><aside>stable</aside>')
    const right = cloneShared(left.shared)
    const observer = cloneShared(left.shared)
    const observerUpdates = vi.fn()
    observer.shared.doc.on("update", observerUpdates)
    const stable = left.root.lastElementChild
    left.root.querySelector("p")!.textContent = "local edit"
    right.root.querySelector("p")!.setAttribute("title", "remote edit")
    await mutationsDelivered()
    const leftUpdate = Y.encodeStateAsUpdate(left.shared.doc)
    const rightUpdate = Y.encodeStateAsUpdate(right.shared.doc)

    const delivered = order === "left-first" ? [leftUpdate, rightUpdate] : [rightUpdate, leftUpdate]
    for(const update of delivered) Y.applyUpdate(observer.shared.doc, update, "client-update")
    // Each originating client receives the other client's update; replaying it is idempotent.
    Y.applyUpdate(left.shared.doc, rightUpdate, "right-client")
    Y.applyUpdate(right.shared.doc, leftUpdate, "left-client")
    Y.applyUpdate(left.shared.doc, rightUpdate, "right-client-duplicate")
    Y.applyUpdate(right.shared.doc, leftUpdate, "left-client-duplicate")
    const converged = '<p id="first" title="remote edit">local edit</p><aside>stable</aside>'
    expect(left.root.innerHTML).toBe(converged)
    expect(right.root.innerHTML).toBe(converged)
    expect(observer.root.innerHTML).toBe(converged)
    expect(observerUpdates).toHaveBeenCalledTimes(2)
    expect(left.root.lastElementChild).toBe(stable)

    left.shared.undo()
    expect(left.root.innerHTML).toBe('<p id="first" title="remote edit">start</p><aside>stable</aside>')
    Y.applyUpdate(right.shared.doc, Y.encodeStateAsUpdate(left.shared.doc), "left-undo")
    Y.applyUpdate(observer.shared.doc, Y.encodeStateAsUpdate(left.shared.doc), "left-undo")
    expect(right.root.innerHTML).toBe(left.root.innerHTML)
    expect(observer.root.innerHTML).toBe(left.root.innerHTML)

    left.shared.redo()
    expect(left.root.innerHTML).toBe(converged)
    Y.applyUpdate(right.shared.doc, Y.encodeStateAsUpdate(left.shared.doc), "left-redo")
    Y.applyUpdate(observer.shared.doc, Y.encodeStateAsUpdate(left.shared.doc), "left-redo")
    expect(right.root.innerHTML).toBe(converged)
    expect(observer.root.innerHTML).toBe(converged)
  })

  it("commits pending DOM edits under the local origin before a provider applies a sync message", () => {
    const source = createShared("<p>before</p>")
    const ydoc = new Y.Doc()
    Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(source.shared.doc))
    const root = document.createElement("main")
    const shared = new SharedDOMDoc("ws://localhost:1234", "room", [], ["◆"], {root, ydoc, connect: false})
    sharedDocs.push(shared)
    const provider = shared.provider!
    const remote = cloneShared(shared)
    remote.root.title = "remote title"
    remote.shared.syncFromDOM()
    // The provider broadcasts every update except those it applied itself.
    const broadcast: Uint8Array[] = []
    shared.doc.on("update", (update: Uint8Array, origin: unknown) => { if(origin !== provider) broadcast.push(update) })

    root.firstElementChild!.textContent = "pending local content"
    const message = encoding.createEncoder()
    syncProtocol.writeUpdate(message, Y.encodeStateAsUpdate(remote.shared.doc))
    provider.messageHandlers[messageSync](encoding.createEncoder(), decoding.createDecoder(encoding.toUint8Array(message)), provider, true, messageSync)

    expect(root.title).toBe("remote title")
    expect(root.firstElementChild!.textContent).toBe("pending local content")
    const peer = cloneShared(source.shared)
    broadcast.forEach(update => Y.applyUpdate(peer.shared.doc, update, "remote-client"))
    expect(peer.root.firstElementChild!.textContent).toBe("pending local content")
    shared.undo()
    expect(root.firstElementChild!.textContent).toBe("before")
  })

  it("attributes live updates from older peers using their Yjs writer and presence edit signal", () => {
    const {shared: source} = createShared("<p>Hello</p>")
    const ydoc = new Y.Doc()
    Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(source.doc))
    const root = document.createElement("main")
    const shared = new SharedDOMDoc("ws://localhost:1234", "room", [], ["◆"], {root, ydoc, connect: false})
    sharedDocs.push(shared)
    const provider = shared.provider!
    const alex = cloneShared(shared).shared
    const sam = cloneShared(shared).shared
    const clientId = alex.awareness.clientID
    const user = {name: "Alex", color: "#2563eb"}
    alex.setUser(user)
    sam.setUser({name: "Sam", lastChange: 1})
    const sendPresence = (peer: SharedDOMDoc) => {
      applyAwarenessUpdate(shared.awareness, encodeAwarenessUpdate(peer.awareness, [peer.awareness.clientID]), provider)
    }
    sendPresence(alex)
    sendPresence(sam)
    const authors: ReturnType<SharedDOMDoc["documentChangeAuthors"]>[] = []
    shared.doc.on("afterTransaction", transaction => {
      if(shared.isDocumentTransaction(transaction)) authors.push(shared.documentChangeAuthors(transaction))
    })
    const text = (alex.body.firstChild as Y.XmlElement).firstChild as Y.XmlText
    const sendUpdate = (edit: () => void, snapshot = false) => {
      const vector = Y.encodeStateVector(alex.doc)
      edit()
      const message = encoding.createEncoder()
      if(snapshot) syncProtocol.writeSyncStep2(message, alex.doc, vector)
      else syncProtocol.writeUpdate(message, Y.encodeStateAsUpdate(alex.doc, vector))
      provider.messageHandlers[messageSync](encoding.createEncoder(), decoding.createDecoder(encoding.toUint8Array(message)), provider, true, messageSync)
    }

    sendUpdate(() => text.insert(5, "!"))
    expect(authors.at(-1)).toEqual([[clientId, user]])
    sendUpdate(() => {
      text.delete(5, 1)
      sendPresence(alex)
    })
    expect(root.textContent).toBe("Hello")
    expect(authors.at(-1)).toEqual([[clientId, expect.objectContaining(user)]])

    // A cursor move carrying the same lastChange must not attribute the next deletion.
    alex.awareness.setLocalStateField("selection", {anchor: null, focus: null})
    sendPresence(alex)
    sendUpdate(() => text.delete(4, 1))
    expect(authors.at(-1)).toEqual([])

    sendUpdate(() => {
      text.delete(3, 1)
      alex.setUser({lastChange: 2})
      sam.setUser({lastChange: 2})
      sendPresence(alex)
      sendPresence(sam)
    })
    expect(authors.at(-1)).toEqual([])

    sendUpdate(() => text.insert(0, "Saved "), true)
    expect(root.textContent).toBe("Saved Hel")
    expect(authors.at(-1)).toEqual([])
  })

  it("undoes a pending DOM edit as its own step", async () => {
    const {root, shared} = createShared("<p>one</p>")
    root.firstElementChild!.textContent = "two"
    await mutationsDelivered()
    shared.stopCapturing()
    root.firstElementChild!.textContent = "three"
    shared.undo()
    expect(root.firstElementChild!.textContent).toBe("two")
    shared.undo()
    expect(root.firstElementChild!.textContent).toBe("one")
  })

  it("reconciles a new top-level block without revisiting unrelated siblings", async () => {
    const {root, shared} = createShared('<p class="authored">text</p>'.repeat(100))
    const unrelated = shared.body.get(99) as Y.XmlElement
    const children = vi.spyOn(unrelated, "toArray")
    const attributes = vi.spyOn(unrelated, "getAttributes")
    const paragraph = document.createElement("p")
    paragraph.textContent = "new"
    root.firstElementChild!.after(paragraph)
    root.firstElementChild!.firstChild!.textContent = "typed"
    await mutationsDelivered()
    expect(shared.body.get(0).toString()).toContain("typed")
    expect(shared.body.get(1).toString()).toContain("new")
    shared.doc.transact(() => shared.body.insert(0, [new Y.XmlElement("hr")]), "remote-client")
    expect(root.firstElementChild!.localName).toBe("hr")
    expect(children).not.toHaveBeenCalled()
    expect(attributes).not.toHaveBeenCalled()
  })

  it("reconciles overlapping nested mutation containers using their parent chains", async () => {
    const depth = 30
    const {root, shared} = createShared(`${"<div>".repeat(depth)}${"</div>".repeat(depth)}`)
    const containers: Element[] = [root]
    let current: Element = root
    for(let index = 0; index < depth; index++) {
      current = current.firstElementChild!
      containers.push(current)
    }
    const contains = containers.map(container => vi.spyOn(container, "contains"))

    containers.forEach((container, index) => {
      const child = document.createElement("b")
      container.append(child)
      child.setAttribute("data-depth", String(index))
    })
    await mutationsDelivered()

    contains.forEach(spy => expect(spy).not.toHaveBeenCalled())
    expect(shared.body.toString()).toContain('<b data-depth="0"></b>')
    expect(shared.body.toString()).toContain(`<b data-depth="${depth}"></b>`)

    const updatedHTML = root.innerHTML
    shared.undo()
    expect(root.innerHTML).toBe(`${"<div>".repeat(depth)}${"</div>".repeat(depth)}`)
    shared.redo()
    expect(root.innerHTML).toBe(updatedHTML)
    expect(cloneShared(shared).root.innerHTML).toBe(updatedHTML)
  })

  it("maps new descendant mutations within their changed container", async () => {
    const {root, shared} = createShared('<p>edited</p><aside>untouched</aside>')
    const unrelated = shared.body.get(1) as Y.XmlElement
    const attributes = vi.spyOn(unrelated, "getAttributes")
    const children = vi.spyOn(unrelated, "toArray")
    const paragraph = root.firstElementChild!
    const link = document.createElement("a")
    paragraph.append(link)
    link.append(document.createTextNode("first"))
    link.firstChild!.textContent = "current"
    link.setAttribute("href", "https://example.com")
    await mutationsDelivered()

    expect(shared.body.get(0).toString()).toContain('<a href="https://example.com">current</a>')
    expect(attributes).not.toHaveBeenCalled()
    expect(children).not.toHaveBeenCalled()
    const peer = cloneShared(shared)
    expect(peer.root.innerHTML).toBe(root.innerHTML)
    shared.undo()
    expect(root.innerHTML).toBe('<p>edited</p><aside>untouched</aside>')
    shared.redo()
    expect(root.querySelector("a")?.textContent).toBe("current")
  })

  it("batches a complete remote child replacement without changing retained nodes", () => {
    const {root, shared} = createShared('<p>Old one</p><p>Old two</p>')
    const replace = vi.spyOn(root, "replaceChildren")
    const paragraph = new Y.XmlElement("p")
    paragraph.insert(0, [new Y.XmlText("New")])
    const comment = shared.domToYxmlNode(document.createComment("keep"))!
    shared.doc.transact(() => {
      shared.body.delete(0, shared.body.length)
      shared.body.insert(0, [paragraph, comment])
    }, "remote-client")
    expect(replace).toHaveBeenCalledOnce()
    expect(root.innerHTML).toBe('<p>New</p><!--keep-->')

    replace.mockClear()
    const retained = root.firstElementChild!
    shared.doc.transact(() => shared.body.insert(1, [new Y.XmlElement("hr")]), "remote-client")
    expect(root.firstElementChild).toBe(retained)
    expect(replace).not.toHaveBeenCalled()
  })

  it("retains ignored children during a complete remote content replacement", () => {
    const {root, shared} = createShared('<p>Old</p><aside class="◆editor-only">Editor</aside>')
    const appendix = root.lastElementChild!
    const replace = vi.spyOn(root, "replaceChildren")
    shared.doc.transact(() => {
      shared.body.delete(0, shared.body.length)
      shared.body.insert(0, [new Y.XmlElement("hr")])
    }, "remote-client")
    expect(replace).not.toHaveBeenCalled()
    expect(root.contains(appendix)).toBe(true)
    expect(root.querySelector("hr")).not.toBeNull()
    expect(shared.body.toString()).not.toContain("Editor")
  })

  it("continues observing templates inserted immediately before a remote update", async () => {
    const {root, shared} = createShared("<p>Initial</p>")
    const template = document.createElement("template")
    template.innerHTML = "<p>Template</p>"
    root.append(template)
    shared.doc.transact(() => shared.body.setAttribute("title", "remote"), "remote-client")
    template.content.firstChild!.textContent = "Changed after remote update"
    await mutationsDelivered()
    const peer = cloneShared(shared)
    expect(peer.root.querySelector("template")!.content.textContent).toBe("Changed after remote update")
  })

  it("synchronizes document attributes independently and preserves markers on undo", async () => {
    const {owner, shared} = createDocumentShared("", "<p>Body</p>", "en")
    owner.documentElement.setAttribute("dir", "rtl")
    owner.documentElement.setAttribute("class", "theme ◆local")
    owner.documentElement.setAttribute("style", "color: red")
    owner.documentElement.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve")
    await mutationsDelivered()
    const restored = cloneDocumentShared(shared).owner.documentElement
    expect(restored.getAttribute("dir")).toBe("rtl")
    expect(restored.className).toBe("theme")
    expect(restored.getAttribute("style")).toBe("color: red")
    expect(restored.getAttributeNS("http://www.w3.org/XML/1998/namespace", "space")).toBe("preserve")
    expect(restored.lang).toBe("en")
    shared.undo()
    expect(owner.documentElement.hasAttribute("dir")).toBe(false)
    expect(owner.documentElement.className).toBe("◆local")
    shared.redo()
    expect(owner.documentElement.getAttribute("dir")).toBe("rtl")
  })

  it("synchronizes document palette accents with peers and undo history", async () => {
    const {owner, shared} = createDocumentShared("", "<p>Body</p>")
    owner.documentElement.style.setProperty("--ww-theme-accent-2", "#123456")
    await mutationsDelivered()
    const peer = cloneDocumentShared(shared)
    expect(peer.owner.documentElement.style.getPropertyValue("--ww-theme-accent-2")).toBe("#123456")
    shared.undo()
    expect(owner.documentElement.style.getPropertyValue("--ww-theme-accent-2")).toBe("")
  })

  it("reconciles wide documents without materializing the sibling array for each child", () => {
    const {root, shared} = createShared("<p>text</p>".repeat(1000))
    const first = root.firstElementChild!
    const siblings = vi.spyOn(shared.body, "toArray")
    first.textContent = "edited"
    shared.syncFromDOM()
    expect(siblings.mock.calls.length).toBeLessThan(5)
    expect(shared.body.firstChild?.toString()).toContain("edited")
    shared.undo()
    expect(root.firstElementChild).toBe(first)
    expect(first.textContent).toBe("text")
    expect(root.children).toHaveLength(1000)
  })

  it("round trips nested template contents, namespaces and comments", () => {
    const html = '<template><section><!--note--><template><svg><circle r="2"></circle></svg></template></section></template>'
    const {shared} = createDocumentShared(html, '<template><review-widget value="yes"></review-widget></template>')
    const {owner} = cloneDocumentShared(shared)
    expect(owner.head.innerHTML).toBe(html)
    expect(owner.body.querySelector("template")!.innerHTML).toBe('<review-widget value="yes"></review-widget>')
    expect(owner.head.querySelector("template")!.content.querySelector("template")!.content.querySelector("svg")!.namespaceURI).toBe("http://www.w3.org/2000/svg")
  })

  it("observes template content edits and keeps them undoable after insertion and replacement", async () => {
    const {root, shared} = createShared('<template><p>Before</p></template>')
    const template = root.querySelector("template")!
    template.content.querySelector("p")!.textContent = "After"
    await mutationsDelivered()
    expect(cloneShared(shared).root.querySelector("template")!.innerHTML).toBe("<p>After</p>")
    shared.undo()
    expect(template.innerHTML).toBe("<p>Before</p>")
    shared.redo()
    expect(template.innerHTML).toBe("<p>After</p>")
    root.innerHTML = '<template><template><b>New</b></template></template>'
    await mutationsDelivered()
    const nested = root.querySelector("template")!.content.querySelector("template")!
    nested.content.querySelector("b")!.textContent = "Updated"
    await mutationsDelivered()
    expect(cloneShared(shared).root.innerHTML).toContain("Updated")
  })

  it("supports roots owned by another document", () => {
    const owner = document.implementation.createHTMLDocument("")
    const root = owner.createElement("main")
    root.innerHTML = "<p>foreign document</p>"
    const shared = new SharedDOMDoc(undefined, undefined, [], ["◆"], {root})
    sharedDocs.push(shared)

    expect(shared.body.firstChild?.toString()).toContain("foreign document")
    expect(shared.yxmlToDomNode(shared.body)?.ownerDocument).toBe(owner)
  })

  it("always initializes a Y document from the complete editable light DOM", () => {
    const {root, shared} = createShared("text<!--note--><section id=one><p>Hello</p></section>")
    root.setAttribute("lang", "en")
    shared.syncFromDOM()

    expect(shared.doc).toBeInstanceOf(Y.Doc)
    expect(shared.body.getAttribute("lang")).toBe("en")
    expect(shared.body.toArray()).toHaveLength(3)
    expect(shared.body.toArray()[0]).toBeInstanceOf(Y.XmlText)
    expect(shared.body.toArray()[2].toString()).toContain("<section id=\"one\"><p>Hello</p></section>")
  })

  it("hydrates stale DOM from an already initialized Y document", () => {
    const source = createShared("<article data-state=ready><p>Shared</p><!--tail--></article>").shared
    const {root} = cloneShared(source, "<p>stale</p>")

    expect(root.innerHTML).toBe("<article data-state=\"ready\"><p>Shared</p><!--tail--></article>")
  })

  it("preserves empty attributes and filters editing attributes and marker classes", () => {
    const root = document.createElement("main")
    root.innerHTML = '<p hidden class="content ◆ ◆text-selected">Hello</p>'
    root.contentEditable = "true"
    root.spellcheck = false
    const shared = new SharedDOMDoc(undefined, undefined, ["contenteditable", "spellcheck"], ["◆"], {root})
    sharedDocs.push(shared)

    const yParagraph = shared.body.firstChild as Y.XmlElement
    expect(shared.body.getAttribute("contenteditable")).toBeUndefined()
    expect(shared.body.getAttribute("spellcheck")).toBeUndefined()
    expect(yParagraph.getAttribute("hidden")).toBe("")
    expect(yParagraph.getAttribute("class")).toBe("content")
  })

  it("keeps editor-only elements and shadow contents out of the shared tree", async () => {
    const {root, shared} = createShared("<p>content</p>")
    const helper = document.createElement("button")
    helper.classList.add("◆", "◆editor-only")
    helper.textContent = "helper"
    root.append(helper)
    const shadow = root.attachShadow({mode: "open"})
    shadow.innerHTML = "<div>overlay</div>"
    await mutationsDelivered()

    expect(shared.body.toArray()).toHaveLength(1)
    expect(shared.body.toString()).not.toContain("helper")
    expect(shared.body.toString()).not.toContain("overlay")
  })

  it("round-trips SVG namespaces and case-sensitive SVG node names", () => {
    const {shared} = createShared('<svg viewBox="0 0 10 10"><linearGradient id="g"></linearGradient><circle cx="5"></circle></svg>')
    const {root} = cloneShared(shared)
    const svg = root.firstElementChild!

    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg")
    expect(svg.firstElementChild?.localName).toBe("linearGradient")
    expect(svg.lastElementChild?.namespaceURI).toBe("http://www.w3.org/2000/svg")
  })

  it("preserves an explicit null element namespace during hydration and remote rendering", async () => {
    const {root, shared} = createShared()
    const element = document.createElementNS(null, "custom-node")
    element.append("content")
    root.append(element)
    await mutationsDelivered()

    expect((shared.body.toArray().at(-1) as Y.XmlElement).getAttribute("__domeditor_namespace")).toBe("")
    const {root: peerRoot} = cloneShared(shared)
    expect(peerRoot.lastElementChild?.namespaceURI).toBeNull()

    const yElement = shared.body.toArray().at(-1) as Y.XmlElement
    const yText = yElement.firstChild as Y.XmlText
    shared.doc.transact(() => yText.insert(yText.length, " updated"), "remote-client")

    expect(root.lastElementChild).toBe(element)
    expect(element.namespaceURI).toBeNull()
    expect(element.textContent).toBe("content updated")
  })

  it("skips malformed remote element and attribute names without aborting reconciliation", () => {
    const {root, shared} = createShared("<p>content</p>")
    const paragraph = shared.body.firstChild as Y.XmlElement
    const malformed = new Y.XmlElement("")
    const valid = new Y.XmlElement("aside")
    valid.insert(0, [new Y.XmlText("valid sibling")])

    expect(() => shared.doc.transact(() => {
      paragraph.setAttribute("bad name", "ignored")
      shared.body.insert(shared.body.length, [malformed, valid])
    }, "remote-client")).not.toThrow()

    expect(Array.from(root.firstElementChild!.attributes).some(attribute => attribute.name === "bad name")).toBe(false)
    expect(root.querySelector("aside")?.textContent).toBe("valid sibling")
  })

  it("shares the same Y document and awareness instance with its websocket provider", () => {
    const root = document.createElement("main")
    const shared = new SharedDOMDoc("ws://localhost:1234", "room", [], ["◆"], {root, connect: false})
    sharedDocs.push(shared)

    expect(shared.provider?.doc).toBe(shared.doc)
    expect(shared.provider?.awareness).toBe(shared.awareness)
    expect(shared.provider?.shouldConnect).toBe(false)
  })
})

describe("DOM to Yjs synchronization", () => {
  it("publishes lastChange only for local authored document updates", () => {
    const {root, shared} = createShared("<p>content</p>")
    shared.setUser({lastChange: 1})
    const now = vi.spyOn(Date, "now").mockReturnValue(1234)

    shared.syncFromDOM()
    expect((shared.awareness.getLocalState()?.user as {lastChange?: number}).lastChange).toBe(1)

    root.firstElementChild!.textContent = "edited"
    shared.syncFromDOM()
    expect((shared.awareness.getLocalState()?.user as {lastChange?: number}).lastChange).toBe(1234)

    now.mockRestore()
  })

  it("synchronizes transitions into and out of editor-only state", async () => {
    const {root, shared} = createShared("<p>content</p>")
    const paragraph = root.firstElementChild!

    paragraph.classList.add("◆editor-only")
    await mutationsDelivered()
    expect(shared.body.toArray()).toHaveLength(0)

    paragraph.classList.remove("◆editor-only")
    await mutationsDelivered()
    expect(shared.body.toString()).toContain("<p>content</p>")

    paragraph.setAttribute("data-webwriter-editor-only", "")
    await mutationsDelivered()
    expect(shared.body.toArray()).toHaveLength(0)

    paragraph.removeAttribute("data-webwriter-editor-only")
    await mutationsDelivered()
    expect(shared.body.toString()).toContain("<p>content</p>")
  })

  it("round-trips reserved-looking authored attributes without treating them as metadata", () => {
    const {root, shared} = createShared("<p>content</p>")
    const paragraph = root.firstElementChild!
    paragraph.setAttribute("__domeditor_node_kind", "comment")
    paragraph.setAttribute("__domeditor_namespace", "authored-value")
    paragraph.setAttribute("__domeditor_minimum_repair", "authored-value")
    paragraph.setAttribute("__domeditor_user_attribute__example", "user-value")

    shared.syncFromDOM()
    const {root: peerRoot} = cloneShared(shared)
    const peerParagraph = peerRoot.firstElementChild!
    expect(peerParagraph.localName).toBe("p")
    expect(peerParagraph.getAttribute("__domeditor_node_kind")).toBe("comment")
    expect(peerParagraph.getAttribute("__domeditor_namespace")).toBe("authored-value")
    expect(peerParagraph.getAttribute("__domeditor_minimum_repair")).toBe("authored-value")
    expect(peerParagraph.getAttribute("__domeditor_user_attribute__example")).toBe("user-value")
  })

  it("round-trips namespaced attributes", () => {
    const {root, shared} = createShared()
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use")
    use.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", "#icon")
    svg.append(use)
    root.append(svg)
    shared.syncFromDOM()

    const {root: peerRoot} = cloneShared(shared)
    const peerUse = peerRoot.querySelector("use")!
    expect(peerUse.getAttributeNS("http://www.w3.org/1999/xlink", "href")).toBe("#icon")
  })

  it("captures character-data, attribute add/update/removal, and body attributes", async () => {
    const {root, shared} = createShared('<p title="old">Hello</p>')
    const paragraph = root.firstElementChild!
    paragraph.firstChild!.textContent = "Hello world"
    paragraph.setAttribute("title", "new")
    paragraph.setAttribute("hidden", "")
    paragraph.removeAttribute("title")
    root.setAttribute("lang", "de")
    await mutationsDelivered()

    const yParagraph = shared.body.firstChild as Y.XmlElement
    expect((yParagraph.firstChild as Y.XmlText).toString()).toBe("Hello world")
    expect(yParagraph.getAttribute("title")).toBeUndefined()
    expect(yParagraph.getAttribute("hidden")).toBe("")
    expect(shared.body.getAttribute("lang")).toBe("de")
  })

  it("captures arbitrary compound widget mutations in one Yjs update", async () => {
    const {root, shared} = createShared("<interactive-widget><p>old</p></interactive-widget>")
    const widget = root.firstElementChild!
    const updates: Uint8Array[] = []
    shared.doc.on("update", update => updates.push(update))

    widget.setAttribute("data-step", "2")
    widget.replaceChildren()
    const heading = document.createElement("h2")
    heading.textContent = "Widget title"
    const output = document.createElement("output")
    output.append("42")
    widget.append(heading, output)
    await mutationsDelivered()

    expect(updates).toHaveLength(1)
    const {root: peerRoot} = cloneShared(shared)
    expect(peerRoot.innerHTML).toBe('<interactive-widget data-step="2"><h2>Widget title</h2><output>42</output></interactive-widget>')
  })

  it("captures insertion, replacement, removal, and moves while retaining unaffected Y nodes", async () => {
    const {root, shared} = createShared("<p>A</p><p>B</p><p>C</p>")
    const yA = shared.body.toArray()[0]
    const [a, b, c] = Array.from(root.children)
    const aside = document.createElement("aside")
    aside.textContent = "X"
    b.replaceWith(aside)
    root.insertBefore(c, a)
    await mutationsDelivered()

    expect(shared.body.toArray()[0].toString()).toBe("<p>C</p>")
    expect(shared.body.toArray()[1]).toBe(yA)
    expect(shared.body.toArray()[2].toString()).toContain("<aside>X</aside>")
    expect(shared.body.toString()).not.toContain("<p>B</p>")
  })

  it("reconciles split, normalized, reparented and replaced nodes without disturbing siblings", async () => {
    const {root, shared} = createShared('<section><p>alpha beta</p><h2>retained</h2><small>swap me</small></section><div></div><aside>tail</aside>')
    const section = root.querySelector("section")!
    const target = root.querySelector("div")!
    const paragraph = section.querySelector("p")!
    const retained = section.querySelector("h2")!
    const tail = root.querySelector("aside")!
    const originalText = paragraph.firstChild as Text

    originalText.splitText(5)
    paragraph.normalize()
    target.append(paragraph)
    const replacement = document.createElement("article")
    replacement.textContent = "replacement"
    section.replaceChild(replacement, section.querySelector("small")!)
    await mutationsDelivered()

    const expected = '<section><h2>retained</h2><article>replacement</article></section><div><p>alpha beta</p></div><aside>tail</aside>'
    const peer = cloneShared(shared)
    expect(root.innerHTML).toBe(expected)
    expect(peer.root.innerHTML).toBe(expected)
    expect(section.querySelector("h2")).toBe(retained)
    expect(root.lastElementChild).toBe(tail)
  })

  it("captures innerHTML replacement and adjacent-text normalization", async () => {
    const {root, shared} = createShared("<div><span>old</span></div>")
    const div = root.firstElementChild!
    div.innerHTML = "new <b>content</b>"
    div.append(document.createTextNode(" one"), document.createTextNode(" two"))
    div.normalize()
    await mutationsDelivered()

    const yDiv = shared.body.firstChild as Y.XmlElement
    expect(yDiv.toArray()).toHaveLength(3)
    expect(yDiv.toString()).toBe("<div>new <b>content</b> one two</div>")
  })

  it("captures comments and comment data changes", async () => {
    const {root, shared} = createShared("<p>A</p><!--before-->")
    const comment = root.lastChild as Comment
    comment.data = "after"
    root.insertBefore(document.createComment("middle"), comment)
    await mutationsDelivered()

    const {root: peerRoot} = cloneShared(shared)
    expect(peerRoot.innerHTML).toBe("<p>A</p><!--middle--><!--after-->")
  })

  it("mirrors processing instructions inside custom elements, including remote edits and undo", async () => {
    const {root, shared} = createShared("")
    const widget = document.createElement("ww-card")
    const instruction = document.createProcessingInstruction("ww-grouping", "group one")
    widget.append(instruction)
    root.append(widget)
    await mutationsDelivered()

    const peer = cloneShared(shared).root
    const peerInstruction = peer.querySelector("ww-card")!.firstChild as ProcessingInstruction
    expect(peerInstruction.nodeType).toBe(7)
    expect(peerInstruction.target).toBe("ww-grouping")
    expect(peerInstruction.data).toBe("group one")

    instruction.data = "group two"
    await mutationsDelivered()
    expect((cloneShared(shared).root.querySelector("ww-card")!.firstChild as ProcessingInstruction).data).toBe("group two")
    shared.stopCapturing()
    instruction.remove()
    await mutationsDelivered()
    shared.undo()
    expect(root.querySelector("ww-card")!.firstChild?.nodeType).toBe(7)
    shared.redo()
    expect(root.querySelector("ww-card")!.firstChild).toBeNull()
    expect(widget.innerHTML).toBe("")
    expect(widget.outerHTML).toBe("<ww-card></ww-card>")
  })

  it("does not create updates for editor marker-only class mutations", async () => {
    const {root, shared} = createShared('<p class="content">A</p>')
    const updates = vi.fn()
    shared.doc.on("update", updates)
    const paragraph = root.firstElementChild!
    paragraph.classList.add("◆", "◆text-selected", "◆presence-caret-anchor-1")
    paragraph.classList.remove("◆text-selected")
    await mutationsDelivered()

    expect(updates).not.toHaveBeenCalled()
    expect((shared.body.firstChild as Y.XmlElement).getAttribute("class")).toBe("content")
  })

  it("does synchronize user class changes made alongside editor marker classes", async () => {
    const {root, shared} = createShared('<p class="before ◆ ◆text-selected">A</p>')
    root.firstElementChild!.classList.replace("before", "after")
    await mutationsDelivered()

    expect((shared.body.firstChild as Y.XmlElement).getAttribute("class")).toBe("after")
  })
})

describe("public document state accessors", () => {
  it("exposes shared head state and clears the local selection", () => {
    const {owner, shared} = createDocumentShared('<title>Page</title>', "<p>Body</p>", "en")
    const title = shared.headElement!.firstChild as Y.XmlElement
    const text = (shared.body.firstChild as Y.XmlElement).firstChild as Y.XmlText

    expect(shared.head).toBeInstanceOf(Y.Map)
    expect(title.nodeName).toBe("title")
    expect(shared.documentAttributes).toBeInstanceOf(Y.XmlElement)
    expect(shared.isWritingToDOM).toBe(false)

    shared.setSelection(text, 2)
    expect(shared.selection?.anchorNode).toBe(text)
    expect(shared.domSelection?.anchorNode).toBe(owner.querySelector("p")!.firstChild)
    expect(shared.awareness.getLocalState()?.selection).not.toBeNull()

    shared.clearSelection()
    expect(shared.selection).toBeNull()
    expect(shared.domSelection).toBeNull()
    expect(shared.awareness.getLocalState()?.selection).toBeNull()
  })

  it("resolves another client's collaborative selection from awareness", () => {
    const {root, shared} = createShared("<p>Hello</p>")
    const peer = cloneShared(shared).shared
    const yText = (shared.body.firstChild as Y.XmlElement).firstChild as Y.XmlText

    peer.awareness.setLocalStateField("selection", {
      anchor: Y.createRelativePositionFromTypeIndex(yText, 1),
      focus: Y.createRelativePositionFromTypeIndex(yText, 4),
    })
    applyAwarenessUpdate(shared.awareness, encodeAwarenessUpdate(peer.awareness, [peer.awareness.clientID]), "peer")

    expect(shared.domSelectionForClient(peer.awareness.clientID)).toMatchObject({
      anchorNode: root.querySelector("p")!.firstChild,
      anchorOffset: 1,
      focusNode: root.querySelector("p")!.firstChild,
      focusOffset: 4,
    })
    expect(shared.domSelectionForClient(-1)).toBeNull()
  })
})

describe("document head synchronization", () => {
  it("mirrors arbitrary authored head elements and the document language", () => {
    const {shared} = createDocumentShared(
      '<meta charset="utf-8"><style>body { color: red }</style><!--head note-->',
      "<p>Body</p>",
      "de-DE",
    )
    const {owner: peer} = cloneDocumentShared(shared, '<meta name="stale" content="yes">', "fr")

    expect(peer.documentElement.getAttribute("lang")).toBe("de-DE")
    expect(peer.head.innerHTML).toBe('<meta charset="utf-8"><style>body { color: red }</style><!--head note-->')
    expect(peer.body.innerHTML).toBe("<p>Body</p>")
  })

  it("propagates direct head and language mutations without sharing editor resources", async () => {
    const {owner, shared} = createDocumentShared('<title>Before</title>', "", "en")
    const editorScript = owner.createElement("script")
    editorScript.setAttribute("data-webwriter-editor-only", "")
    owner.head.append(editorScript)
    owner.title = "After"
    owner.documentElement.setAttribute("lang", "nl")
    const link = owner.createElement("link")
    link.setAttribute("rel", "stylesheet")
    link.setAttribute("href", "data:text/css,")
    owner.head.insertBefore(link, editorScript)
    await mutationsDelivered()

    const {owner: peer} = cloneDocumentShared(shared)
    expect(peer.title).toBe("After")
    expect(peer.documentElement.getAttribute("lang")).toBe("nl")
    expect(peer.head.querySelector('link[rel="stylesheet"]')?.getAttribute("href")).toBe("data:text/css,")
    expect(peer.head.querySelector("[data-webwriter-editor-only]")).toBeNull()
    expect(shared.headElement?.toString()).not.toContain("data-webwriter-editor-only")
  })
})

describe("Yjs to DOM synchronization", () => {
  it("preserves existing and inserted node instances across a preview and acceptance", () => {
    const {root, shared} = createShared('<p>Before</p><!--keep--><test-widget></test-widget>')
    const paragraph = root.firstChild!, comment = paragraph.nextSibling!, widget = root.lastChild!
    paragraph.textContent = "Just edited"
    const preview = shared.beginDOMPreview()
    expect(root.firstChild).toBe(paragraph)
    expect(paragraph.textContent).toBe("Just edited")
    expect(root.lastChild).toBe(widget)
    const inserted = document.createElement("another-widget")
    root.append(inserted)
    paragraph.textContent = "Proposed"
    preview.accept("identity")
    expect(root.firstChild).toBe(paragraph)
    expect(paragraph.nextSibling).toBe(comment)
    expect(comment.nextSibling).toBe(widget)
    expect(root.lastChild).toBe(inserted)
    const rejected = shared.beginDOMPreview()
    paragraph.textContent = "Rejected"
    rejected.reject()
    expect(root.firstChild).toBe(paragraph)
    expect(paragraph.textContent).toBe("Proposed")
    expect(root.lastChild).toBe(inserted)
  })

  it("does not reactivate a stopped observer when DOM synchronization resumes", async () => {
    const {root, shared} = createShared("<p>Hello</p>")
    shared.stopObserve()
    shared.pauseDOMSync()
    shared.resumeDOMSync()

    root.firstElementChild!.textContent = "Changed while stopped"
    await mutationsDelivered()

    expect(shared.body.toString()).toContain("Hello")
    shared.startObserve()
  })

  it("queues shared changes while a transient DOM rendering is active", () => {
    const {root, shared} = createShared("<p>Hello</p>")
    const yParagraph = shared.body.firstChild as Y.XmlElement
    const yText = yParagraph.firstChild as Y.XmlText

    shared.pauseDOMSync()
    shared.doc.transact(() => yText.insert(yText.length, " remote"), "remote-client")
    expect(root.innerHTML).toBe("<p>Hello</p>")

    root.querySelector("p")!.textContent = "Transient preview"
    shared.syncFromDOM()
    expect(yParagraph.toString()).toContain("Hello remote")

    expect(shared.resumeDOMSync()).toBe(true)
    expect(root.innerHTML).toBe("<p>Hello remote</p>")
  })

  it("keeps a rejected DOM preview private and restores queued shared changes", async () => {
    const {root, shared} = createShared("<p>Before</p>")
    const preview = shared.beginDOMPreview()
    root.innerHTML = "<article>Private preview</article>"
    await mutationsDelivered()

    expect(shared.body.toString()).toContain("Before")
    expect(shared.body.toString()).not.toContain("Private preview")

    const remote = new Y.XmlElement("aside")
    remote.insert(0, [new Y.XmlText("Remote")])
    shared.doc.transact(() => shared.body.insert(shared.body.length, [remote]), "remote-client")
    expect(root.textContent).toBe("Private preview")

    expect(preview.reject()).toBe(true)
    expect(root.textContent).toContain("Before")
    expect(root.textContent).toContain("Remote")
    expect(preview.active).toBe(false)
  })

  it("merges an accepted DOM preview with queued changes and captures it for selective undo", async () => {
    const {root, shared} = createShared("<p>Before</p>")
    const preview = shared.beginDOMPreview()
    root.innerHTML = "<article>Accepted preview</article>"
    await mutationsDelivered()

    const remote = new Y.XmlElement("aside")
    remote.insert(0, [new Y.XmlText("Remote")])
    shared.doc.transact(() => shared.body.insert(shared.body.length, [remote]), "remote-client")

    expect(preview.accept("reviewed-change")).toBe(true)
    expect(root.textContent).toContain("Accepted preview")
    expect(root.textContent).toContain("Remote")
    expect(shared.hasCapturedChange("reviewed-change")).toBe(true)

    const later = document.createElement("footer")
    later.textContent = "Later"
    root.append(later)
    await mutationsDelivered()

    expect(shared.undoCapturedChange("reviewed-change")).toBe(true)
    expect(root.textContent).toContain("Before")
    expect(root.textContent).toContain("Remote")
    expect(root.textContent).toContain("Later")
    expect(root.textContent).not.toContain("Accepted preview")
  })

  it("keeps a preview active when accept rejects a duplicate captured change id", () => {
    const {root, shared} = createShared("<p>Before</p>")
    shared.captureDOMChange("existing-change", () => {
      root.firstElementChild!.textContent = "Existing"
    })

    const preview = shared.beginDOMPreview()
    root.innerHTML = "<p>Preview</p>"
    expect(() => preview.accept("existing-change")).toThrow("already exists")
    expect(preview.active).toBe(true)

    expect(preview.reject()).toBe(true)
    expect(root.textContent).toBe("Existing")
  })

  it("applies remote text and attribute changes without replacing the existing DOM element", () => {
    const {root, shared} = createShared('<p title="old">Hello</p>')
    const paragraph = root.firstElementChild!
    const yParagraph = shared.body.firstChild as Y.XmlElement
    const yText = yParagraph.firstChild as Y.XmlText

    shared.doc.transact(() => {
      yText.insert(5, " remote")
      yParagraph.setAttribute("title", "new")
      yParagraph.setAttribute("hidden", "")
    }, "remote-client")

    expect(root.firstElementChild).toBe(paragraph)
    expect(paragraph.textContent).toBe("Hello remote")
    expect(paragraph.getAttribute("title")).toBe("new")
    expect(paragraph.getAttribute("hidden")).toBe("")
  })

  it("preserves remote reference metadata and derives references from the current authored DOM", () => {
    const {root, shared} = createShared('<p><a href="#source" data-reference=\'{"type":"book","title":"Before"}\'>citation</a></p>')
    const anchor = root.querySelector<HTMLAnchorElement>("a")!
    const yParagraph = shared.body.firstChild as Y.XmlElement
    const yAnchor = yParagraph.firstChild as Y.XmlElement
    const remoteMetadata = JSON.stringify({type: "book", title: "After", author: [{family: "Ng"}]})

    shared.doc.transact(() => yAnchor.setAttribute("data-reference", remoteMetadata), "remote-client")

    expect(root.querySelector("a")).toBe(anchor)
    expect(anchor.getAttribute("data-reference")).toBe(remoteMetadata)
    expect(yAnchor.getAttribute("data-reference")).toBe(remoteMetadata)
    const references = collectReferences(root)
    expect(references).toHaveLength(1)
    expect(references[0]).toMatchObject({href: "#source", data: JSON.parse(remoteMetadata)})
    expect(references[0].anchors).toEqual([anchor])
    expect(root.shadowRoot).toBeNull()
    expect(root.innerHTML).not.toContain("◆document-references")
  })

  it("applies remote insertion, deletion, and nested content", () => {
    const {root, shared} = createShared("<p>A</p><p>B</p>")
    const section = new Y.XmlElement("section")
    const heading = new Y.XmlElement("h2")
    heading.insert(0, [new Y.XmlText("Remote")])
    section.insert(0, [heading])

    shared.doc.transact(() => {
      shared.body.delete(0, 1)
      shared.body.insert(1, [section])
    }, "remote-client")

    expect(root.innerHTML).toBe("<p>B</p><section><h2>Remote</h2></section>")
  })

  it("captures a widget's own light-DOM changes after remote insertion", async () => {
    const tagName = "interactive-widget"
    const {root, shared} = createShared()

    shared.doc.transact(() => shared.body.insert(0, [new Y.XmlElement(tagName)]), "remote-client")
    const output = document.createElement("output")
    output.textContent = "initialized"
    root.firstElementChild!.append(output)
    await mutationsDelivered()

    expect(root.innerHTML).toBe(`<${tagName}><output>initialized</output></${tagName}>`)
    expect(shared.body.toString()).toContain("<output>initialized</output>")
  })

  it("preserves ignored editing attributes and marker classes during remote rendering", () => {
    const {root, shared} = createShared('<p class="content">A</p>')
    root.contentEditable = "true"
    root.spellcheck = false
    const paragraph = root.firstElementChild!
    paragraph.classList.add("◆", "◆text-selected")
    const yParagraph = shared.body.firstChild as Y.XmlElement

    shared.doc.transact(() => yParagraph.setAttribute("class", "remote"), "remote-client")

    expect(root.contentEditable).toBe("true")
    expect(root.spellcheck).toBe(false)
    expect(paragraph.classList.contains("remote")).toBe(true)
    expect(paragraph.classList.contains("◆text-selected")).toBe(true)
  })

  it("synchronizes changes between two clients in both directions", async () => {
    const left = createShared("<p>Hello</p>")
    const right = cloneShared(left.shared)

    left.root.firstElementChild!.append(" left")
    await mutationsDelivered()
    Y.applyUpdate(right.shared.doc, Y.encodeStateAsUpdate(left.shared.doc), "left-client")
    expect(right.root.innerHTML).toBe("<p>Hello left</p>")

    right.root.firstElementChild!.setAttribute("data-peer", "right")
    right.root.append(document.createElement("hr"))
    await mutationsDelivered()
    Y.applyUpdate(left.shared.doc, Y.encodeStateAsUpdate(right.shared.doc), "right-client")
    expect(left.root.innerHTML).toBe('<p data-peer="right">Hello left</p><hr>')
  })

  it("converges concurrent text and structural edits from two clients", async () => {
    const left = createShared("<p>A</p>")
    const right = cloneShared(left.shared)

    left.root.querySelector("p")!.firstChild!.textContent = "AL"
    const leftAside = document.createElement("aside")
    leftAside.textContent = "left"
    left.root.append(leftAside)
    right.root.querySelector("p")!.firstChild!.textContent = "AR"
    const rightAside = document.createElement("aside")
    rightAside.textContent = "right"
    right.root.append(rightAside)
    await mutationsDelivered()

    const leftUpdate = Y.encodeStateAsUpdate(left.shared.doc)
    const rightUpdate = Y.encodeStateAsUpdate(right.shared.doc)
    Y.applyUpdate(left.shared.doc, rightUpdate, "right-client")
    Y.applyUpdate(right.shared.doc, leftUpdate, "left-client")

    expect(Y.encodeStateAsUpdate(left.shared.doc)).toEqual(Y.encodeStateAsUpdate(right.shared.doc))
    expect(left.root.innerHTML).toBe(right.root.innerHTML)
    expect(left.root.textContent).toContain("L")
    expect(left.root.textContent).toContain("R")
    expect(left.root.querySelectorAll("aside")).toHaveLength(2)
  })

  it.each([1, 17, 2026])("converges reproducible mixed DOM edit sequences (seed %i)", async seed => {
    const left = createShared('<p>start</p><x-note data-kind="authored"><span>widget</span></x-note><!--note--><section><em>stable</em></section>')
    const right = cloneShared(left.shared)
    const stable = [left.root.querySelector("section"), right.root.querySelector("section")]
    const widget = [left.root.querySelector("x-note"), right.root.querySelector("x-note")]
    const clients = [left, right]
    const trace: string[] = []
    let randomState = seed
    const next = () => ((randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0) >>> 16)
    const edit = (clientIndex: number, step: number) => {
      const {root} = clients[clientIndex]
      const operation = next() % 4
      trace.push(`${clientIndex}:${operation}`)
      if(operation === 0) root.querySelector("p")!.append(String(step))
      else if(operation === 1) root.querySelector("p")!.setAttribute("data-step", String(step))
      else if(operation === 2) {
        const aside = document.createElement("aside")
        aside.textContent = `${clientIndex}-${step}`
        root.insertBefore(aside, root.querySelector("section"))
      }
      else Array.from(root.childNodes).find(node => node.nodeType === Node.COMMENT_NODE)!.textContent = `note-${clientIndex}-${step}`
    }

    for(let step = 0; step < 12; step++) {
      const clientIndex = next() % 2
      edit(clientIndex, step)
      if(step % 3 === 0) edit(1 - clientIndex, step)
      await mutationsDelivered()
      const updates = clients.map(({shared}) => Y.encodeStateAsUpdate(shared.doc))
      Y.applyUpdate(left.shared.doc, updates[1], "right-client")
      Y.applyUpdate(right.shared.doc, updates[0], "left-client")
      const context = `seed ${seed}, step ${step}, edits ${trace.join(" ")}`
      expect(right.root.innerHTML, context).toBe(left.root.innerHTML)
      expect(right.shared.body.toString(), context).toBe(left.shared.body.toString())
      expect(Y.encodeStateVector(right.shared.doc), context).toEqual(Y.encodeStateVector(left.shared.doc))
      for(let index = 0; index < clients.length; index++) {
        expect(clients[index].root.querySelector("section"), context).toBe(stable[index])
        expect(clients[index].root.querySelector("x-note"), context).toBe(widget[index])
        expect(clients[index].root.querySelector("x-note")?.outerHTML, context).toBe('<x-note data-kind="authored"><span>widget</span></x-note>')
      }
    }

    const beforeUndo = left.root.innerHTML
    left.shared.undo()
    expect(left.root.innerHTML, `seed ${seed}, undo changed the document`).not.toBe(beforeUndo)
    Y.applyUpdate(right.shared.doc, Y.encodeStateAsUpdate(left.shared.doc), "left-undo")
    expect(right.root.innerHTML, `seed ${seed}, undo`).toBe(left.root.innerHTML)
    left.shared.redo()
    Y.applyUpdate(right.shared.doc, Y.encodeStateAsUpdate(left.shared.doc), "left-redo")
    expect(left.root.innerHTML, `seed ${seed}, redo`).toBe(beforeUndo)
    expect(right.root.innerHTML, `seed ${seed}, remote redo`).toBe(beforeUndo)
  })
})

describe("relative selections and history", () => {
  it("reattaches undo to all elected mirror scopes and discards the previous mirror's history", () => {
    const {owner, shared} = createDocumentShared("<title>Original</title>", "<p>before</p>", "en")
    owner.body.firstElementChild!.textContent = "previous local edit"
    shared.syncFromDOM()
    expect(shared.canUndo).toBe(true)

    const {shared: replacement} = createDocumentShared("<title>Elected</title>", "<p>new body</p>", "de")
    const mirror = new Y.Map<Y.XmlElement | Y.Map<unknown>>()
    mirror.set("body", replacement.body.clone())
    mirror.set("head", replacement.headElement!.clone())
    mirror.set("attributes", replacement.documentAttributes!.clone())
    const metadata = new Y.Map<unknown>()
    metadata.set("language", "de")
    mirror.set("metadata", metadata)
    shared.doc.getMap("domeditor").set("document", mirror)
    expect(shared.canUndo).toBe(false)
    expect(owner.title).toBe("Elected")
    expect(owner.body.textContent).toBe("new body")
    expect(owner.documentElement.lang).toBe("de")

    const paragraph = owner.body.firstElementChild!
    const end = shared.beginUndoGroup()
    paragraph.textContent = "local body"
    owner.title = "Local title"
    owner.documentElement.lang = "fr"
    end()
    shared.undo()
    expect(owner.body.firstElementChild).toBe(paragraph)
    expect(paragraph.textContent).toBe("new body")
    expect(owner.title).toBe("Elected")
    expect(owner.documentElement.lang).toBe("de")
    expect(shared.canUndo).toBe(false)

    shared.redo()
    expect(owner.body.firstElementChild).toBe(paragraph)
    expect(paragraph.textContent).toBe("local body")
    expect(owner.title).toBe("Local title")
    expect(owner.documentElement.lang).toBe("fr")
  })

  it("keeps nested interactive DOM edits in one undo group when scopes end out of order", async () => {
    const {root, shared} = createShared("<p>before</p>")
    const paragraph = root.firstElementChild!
    const endOuter = shared.beginUndoGroup()
    paragraph.textContent = "first"
    const endInner = shared.beginUndoGroup()
    paragraph.textContent = "final"
    endOuter()
    paragraph.textContent = "still grouped"
    endInner()

    shared.undo()
    expect(paragraph.textContent).toBe("before")
    shared.redo()
    expect(paragraph.textContent).toBe("still grouped")
    await mutationsDelivered()
    expect(shared.body.toString()).toContain("still grouped")
  })

  it("restores the capture window when ending an undo group fails", () => {
    const {root, shared} = createShared("<p>before</p>")
    const paragraph = root.firstElementChild!
    const end = shared.beginUndoGroup()
    paragraph.textContent = "grouped"
    const sync = vi.spyOn(shared, "syncFromDOM").mockImplementationOnce(() => {
      throw new Error("sync failed")
    })
    expect(end).toThrow("sync failed")
    sync.mockRestore()

    shared.syncFromDOM()
    shared.stopCapturing()
    paragraph.textContent = "after failure"
    shared.syncFromDOM()
    shared.undo()
    expect(paragraph.textContent).toBe("grouped")
    shared.undo()
    expect(paragraph.textContent).toBe("before")
  })

  it("guards capture and preview lifecycle calls while DOM sync is paused", () => {
    const {root, shared} = createShared("<p>before</p>")
    shared.pauseDOMSync()
    expect(() => shared.captureDOMChange("paused", () => {
      root.firstElementChild!.textContent = "captured"
    })).toThrow("DOM synchronization is paused")
    expect(() => shared.beginDOMPreview()).toThrow("Another temporary DOM rendering is already active")
    expect(shared.hasCapturedChange("paused")).toBe(false)
    expect(shared.undoCapturedChange("missing")).toBe(false)
    expect(shared.resumeDOMSync()).toBe(false)
  })

  it("exposes document mirrors and clears malformed multi-range snapshots", () => {
    const {owner, shared} = createDocumentShared("<title>Title</title>", "<p>Text</p>")
    expect(shared.headElement?.toString()).toContain("<title>Title</title>")
    expect(shared.documentAttributes).toBeInstanceOf(Y.XmlElement)
    expect(shared.head).toBeInstanceOf(Y.Map)

    const text = owner.body.querySelector("p")!.firstChild!
    const relative = shared.relativePositionFromDOMPoint(text, 1)!
    shared.restoreSelection({anchor: Y.relativePositionToJSON(relative), focus: Y.relativePositionToJSON(relative), ranges: [null]} as never)
    expect(shared.selection).toBeNull()
    expect(shared.domSelection).toBeNull()
    expect(shared.awareness.getLocalState()?.selection).toBeNull()
  })

  it("keeps a relative caret anchored through sibling insertion and text edits", async () => {
    const {root, shared} = createShared("<p>alpha beta</p><aside>tail</aside>")
    const text = root.querySelector("p")!.firstChild as Text
    const relative = shared.relativePositionFromDOMPoint(text, 6)!
    const stable = root.lastElementChild

    root.querySelector("p")!.before(document.createElement("h2"))
    text.textContent = "alpha! beta"
    await mutationsDelivered()
    const resolved = shared.domPointFromRelativePosition(relative)
    expect(resolved?.node).toBe(text)
    expect(resolved?.offset).toBe(7)
    expect(root.lastElementChild).toBe(stable)
  })

  it("normalizes invalid DOM selection offsets consistently", () => {
    const {root, shared} = createShared("<p>Hello</p>")
    const paragraph = root.firstElementChild!
    const text = paragraph.firstChild!

    expect(shared.domPointFromRelativePosition(shared.relativePositionFromDOMPoint(text, -1)!)).toMatchObject({
      node: text,
      offset: 0,
    })
    expect(shared.domPointFromRelativePosition(shared.relativePositionFromDOMPoint(text, 2.9)!)).toMatchObject({
      node: text,
      offset: 2,
    })
    expect(shared.domPointFromRelativePosition(shared.relativePositionFromDOMPoint(paragraph, Infinity)!)).toMatchObject({
      node: paragraph,
      offset: 0,
    })
  })

  it("rejects points outside the shared root and relative positions from another Y document", () => {
    const {root, shared} = createShared("<p>Hello</p>")
    const foreign = createShared("<p>Other</p>").shared
    const outside = document.createTextNode("outside")

    expect(shared.relativePositionFromDOMPoint(outside, 2)).toBeNull()
    expect(shared.relativePositionFromDOMPoint(document, 0)).toBeNull()
    const foreignPosition = foreign.relativePositionFromDOMPoint(foreign.root.firstChild!.firstChild!, 2)!
    expect(shared.domPointFromRelativePosition(foreignPosition)).toBeNull()

    expect(root.textContent).toBe("Hello")
  })

  it("accepts legacy selection mutations and converts standalone DOM nodes through the public bridge", () => {
    const {root, shared} = createShared("<p>Hello</p>")
    const text = root.firstElementChild!.firstChild!
    shared.readDomMutation({type: "selection", anchorNode: text, anchorOffset: 2, focusNode: text, focusOffset: 4})
    expect(shared.domSelectionForClient(shared.awareness.clientID)).toMatchObject({
      anchorNode: text, anchorOffset: 2, focusNode: text, focusOffset: 4,
    })

    const converted = shared.domToYxmlNode(document.createComment("note")) as Y.XmlElement
    shared.body.insert(shared.body.length, [converted])
    expect(shared.yxmlToDomNode(converted)?.nodeType).toBe(Node.COMMENT_NODE)
    expect(shared.yxmlToDomNode(converted)?.textContent).toBe("note")
    expect(shared.domToYxmlNode(document.implementation.createDocumentType("html", "", ""))).toBeNull()
    expect(shared.yxmlToDomNode(new Y.XmlFragment())).toBeNull()
  })

  it("rejects foreign Y selection nodes and malformed restored selections", () => {
    const {shared} = createShared("<p>Hello</p>")
    expect(() => shared.setSelection(new Y.XmlText("foreign") as Y.XmlText)).toThrow(TypeError)

    shared.restoreSelection({anchor: {}, focus: {}})
    expect(shared.selection).toBeNull()
  })

  it("rolls back a throwing captured DOM change and preserves observer state", async () => {
    const {root, shared} = createShared("<p>before</p>")
    const paragraph = root.firstElementChild!

    expect(() => shared.captureDOMChange("throwing", () => {
      paragraph.textContent = "transient"
      throw new Error("abort")
    })).toThrow("abort")
    expect(root.innerHTML).toBe("<p>before</p>")
    expect(shared.body.toString()).toContain("<p>before</p>")

    paragraph.textContent = "after"
    await mutationsDelivered()
    expect(shared.body.toString()).toContain("<p>after</p>")
  })

  it("does not re-enable a previously stopped observer after a captured change", async () => {
    const {root, shared} = createShared("<p>before</p>")
    const paragraph = root.firstElementChild!
    shared.stopObserve()

    shared.captureDOMChange("stopped", () => {
      paragraph.textContent = "captured"
    })
    paragraph.textContent = "not captured"
    await mutationsDelivered()
    expect(shared.body.toString()).toContain("<p>captured</p>")
    shared.startObserve()
  })

  it("removes stale attributes whose names shadow object properties", () => {
    const source = createShared("<p>shared</p>").shared
    const {root} = cloneShared(source, '<p toString="stale">stale</p>')
    expect(root.firstElementChild).not.toHaveAttribute("toString")
  })

  it("keeps a local caret attached to shared text across remote edits", () => {
    document.body.innerHTML = "<p>Hello</p>"
    const shared = new SharedDOMDoc(undefined, undefined, ["contenteditable", "spellcheck"], ["◆"])
    sharedDocs.push(shared)
    const text = document.querySelector("p")!.firstChild as Text
    document.getSelection()!.setPosition(text, 3)
    shared.updateLocalSelection()
    const yText = (shared.body.firstChild as Y.XmlElement).firstChild as Y.XmlText

    shared.doc.transact(() => yText.insert(0, "X"), "remote-client")

    expect(document.querySelector("p")!.textContent).toBe("XHello")
    expect(document.getSelection()!.anchorNode).toBe(text)
    expect(document.getSelection()!.anchorOffset).toBe(4)
  })

  it("stores independent slide ranges as relative collaborative selection endpoints", () => {
    const {owner, shared} = createDocumentShared("", "<p>one</p><p>hole</p><p>three</p>")
    owner.body.classList.add("ww-slides")
    const [first, , third] = Array.from(owner.body.children)
    const ranges = [first, third].map(element => {
      const range = owner.createRange()
      range.selectNode(element)
      return range
    })
    const selection = {
      anchorNode: ranges[0].startContainer,
      anchorOffset: ranges[0].startOffset,
      focusNode: ranges[0].endContainer,
      focusOffset: ranges[0].endOffset,
      rangeCount: ranges.length,
      getRangeAt: (index: number) => ranges[index],
    } as unknown as Selection

    shared.updateLocalSelection(selection)

    const stored = shared.awareness.getLocalState()!.selection
    expect(stored.ranges).toHaveLength(2)
    expect(shared.domPointFromRelativePosition(stored.ranges[0].anchor)).toMatchObject({node: owner.body, offset: 0})
    expect(shared.domPointFromRelativePosition(stored.ranges[0].focus)).toMatchObject({node: owner.body, offset: 1})
    expect(shared.domPointFromRelativePosition(stored.ranges[1].anchor)).toMatchObject({node: owner.body, offset: 2})
    expect(shared.domPointFromRelativePosition(stored.ranges[1].focus)).toMatchObject({node: owner.body, offset: 3})
  })

  it("round-trips retained spatial ranges through a snapshot and restoreSelection", () => {
    document.body.innerHTML = "<p>one</p><p>hole</p><p>three</p>"
    document.body.classList.add("ww-canvas")
    const shared = new SharedDOMDoc(undefined, undefined, ["contenteditable", "spellcheck"], ["◆"])
    sharedDocs.push(shared)
    const [first, , third] = Array.from(document.body.children)
    const ranges = [first, third].map(element => {
      const range = document.createRange()
      range.selectNode(element)
      return range
    })
    $.selectRanges(ranges)

    const snapshot = shared.snapshot()
    expect(snapshot.selection?.ranges).toHaveLength(2)
    $.selectDocumentStart()
    shared.restoreSelection(snapshot.selection)

    expect(document.getSelection()!.rangeCount).toBe(1)
    expect($.ranges).toHaveLength(2)
    expect($.selectedElements).toEqual([first, third])
  })

  it("syncs and undoes a disjoint canvas deletion without removing the middle item", () => {
    document.body.innerHTML = "<p>first</p><p>middle</p><p>last</p>"
    document.body.classList.add("ww-canvas")
    const shared = new SharedDOMDoc(undefined, undefined, ["contenteditable", "spellcheck"], ["◆"])
    sharedDocs.push(shared)
    const [first, middle, last] = Array.from(document.body.children)

    $.selectElements([first, last])
    $.delete()
    shared.syncFromDOM()
    shared.stopCapturing()

    expect(document.body.innerHTML).toBe("<p>middle</p>")
    expect(shared.body.toString()).toContain("<p>middle</p>")
    shared.undo()
    expect(document.body.innerHTML).toBe("<p>first</p><p>middle</p><p>last</p>")
    shared.redo()
    expect(document.body.innerHTML).toBe("<p>middle</p>")
    expect(middle.isConnected).toBe(true)
  })

  it("leaves the selection alone after remote edits while another element has focus", () => {
    document.body.innerHTML = "<p>Hello</p><input>"
    const shared = new SharedDOMDoc(undefined, undefined, ["contenteditable", "spellcheck"], ["◆"])
    sharedDocs.push(shared)
    const text = document.querySelector("p")!.firstChild as Text
    document.getSelection()!.setPosition(text, 3)
    shared.updateLocalSelection()
    const yText = (shared.body.firstChild as Y.XmlElement).firstChild as Y.XmlText
    const input = document.querySelector("input")!
    const write = vi.spyOn(shared, "writeSelection")

    input.focus()
    shared.doc.transact(() => yText.insert(0, "X"), "remote-client")
    expect(document.querySelector("p")!.textContent).toBe("XHello")
    expect(write).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(input)

    input.blur()
    shared.doc.transact(() => yText.insert(0, "Y"), "remote-client")
    expect(write).toHaveBeenCalledOnce()
  })

  it("renders shared HTML and SVG scripts without creating executable elements", () => {
    const {shared} = createShared('<script src="https://example.com/a.js"></script><svg><script href="https://example.com/b.js"></script></svg>')
    // Happy DOM cannot run scripts; a script from createElement() would run
    // in a browser, while the fragment parser marks it as already started.
    const createElement = vi.spyOn(document, "createElement")
    const peer = cloneShared(shared)
    const [html, svg] = peer.root.querySelectorAll("script")
    expect(html.namespaceURI).toBe("http://www.w3.org/1999/xhtml")
    expect(html.getAttribute("src")).toBe("https://example.com/a.js")
    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg")
    expect(svg.getAttribute("href")).toBe("https://example.com/b.js")
    expect(html.ownerDocument).toBe(document)
    expect(createElement.mock.calls.some(([name]) => name === "script")).toBe(false)
  })

  it.each([
    ["http://www.w3.org/1999/xhtml", "h:script"],
    ["http://www.w3.org/2000/svg", "svg:script"],
  ])("preserves prefixed shared scripts in %s", (namespace, name) => {
    const {root, shared} = createShared("<p>seed</p>")
    const script = new Y.XmlElement("script")
    script.setAttribute("__domeditor_namespace", namespace)
    script.setAttribute("__domeditor_qualified_name", name)
    script.setAttribute("type", "module")
    script.insert(0, [new Y.XmlText("authored code")])
    shared.doc.transact(() => shared.body.insert(shared.body.length, [script]), "remote-client")
    const rendered = root.lastElementChild!
    expect(rendered.localName).toBe("script")
    expect(rendered.prefix).toBe(name.split(":")[0])
    expect(rendered.namespaceURI).toBe(namespace)
    expect(rendered.textContent).toBe("authored code")
    expect(rendered.getAttribute("type")).toBe("module")
    expect(rendered.attributes.length).toBe(1)
  })

  it("undoes and redoes compound direct DOM mutations in both DOM and Yjs", async () => {
    const {root, shared} = createShared("<p>before</p>")
    const paragraph = root.firstElementChild!
    paragraph.textContent = "after"
    paragraph.setAttribute("data-state", "changed")
    const aside = document.createElement("aside")
    aside.textContent = "new"
    root.append(aside)
    await mutationsDelivered()

    expect(root.innerHTML).toBe('<p data-state="changed">after</p><aside>new</aside>')
    shared.undo()
    expect(root.innerHTML).toBe("<p>before</p>")
    expect(shared.body.toString()).toContain("<p>before</p>")

    shared.redo()
    expect(root.innerHTML).toBe('<p data-state="changed">after</p><aside>new</aside>')
    expect(shared.body.toString()).toContain('<p data-state="changed">after</p><aside>new</aside>')
  })

  it.each([
    ["emoji at the changed prefix", "😀x", "😁x"],
    ["emoji with a shared low surrogate", "x\u{1F600}", "y\u{1FA00}"],
  ])("keeps surrogate pairs intact across replicas and undo/redo (%s)", async (_case, before, after) => {
    const left = createShared(`<p>${before}</p>`)
    const right = cloneShared(left.shared)
    left.root.querySelector("p")!.textContent = after
    await mutationsDelivered()

    Y.applyUpdate(right.shared.doc, Y.encodeStateAsUpdate(left.shared.doc), "left-client")
    expect(left.root.querySelector("p")!.textContent).toBe(after)
    expect(right.root.querySelector("p")!.textContent).toBe(after)

    left.shared.undo()
    Y.applyUpdate(right.shared.doc, Y.encodeStateAsUpdate(left.shared.doc), "left-undo")
    expect(left.root.querySelector("p")!.textContent).toBe(before)
    expect(right.root.querySelector("p")!.textContent).toBe(before)

    left.shared.redo()
    Y.applyUpdate(right.shared.doc, Y.encodeStateAsUpdate(left.shared.doc), "left-redo")
    expect(left.root.querySelector("p")!.textContent).toBe(after)
    expect(right.root.querySelector("p")!.textContent).toBe(after)
  })

  it("does not put remote transactions on the local undo stack", async () => {
    const left = createShared("<p>start</p>")
    const right = cloneShared(left.shared)
    left.root.querySelector("p")!.textContent = "remote"
    await mutationsDelivered()
    Y.applyUpdate(right.shared.doc, Y.encodeStateAsUpdate(left.shared.doc), "left-client")

    right.shared.undo()
    expect(right.root.innerHTML).toBe("<p>remote</p>")

    right.root.querySelector("p")!.setAttribute("data-local", "yes")
    await mutationsDelivered()
    right.shared.undo()
    expect(right.root.innerHTML).toBe("<p>remote</p>")
  })

  it("does not add an undo item when a document sync leaves language and content unchanged", () => {
    const {owner, shared} = createDocumentShared("", "<p>before</p>", "en")
    owner.querySelector("p")!.textContent = "after"
    shared.syncFromDOM()
    shared.stopCapturing()
    shared.syncFromDOM()
    shared.syncFromDOM()

    shared.undo()
    expect(owner.querySelector("p")!.textContent).toBe("before")
    expect(owner.documentElement.lang).toBe("en")
    shared.redo()
    expect(owner.querySelector("p")!.textContent).toBe("after")
    expect(owner.documentElement.lang).toBe("en")
  })
})
