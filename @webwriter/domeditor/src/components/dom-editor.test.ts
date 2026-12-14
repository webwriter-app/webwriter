// @vitest-environment happy-dom
import * as Y from "yjs"
import {SharedDOMDoc} from "../domdoc"
import {restoreSnapshotTextNodeRuns} from "../editor-bridge"
import type {EditorDocumentUpdate} from "../editor-document-sync"
import {emptyVersionHistoryState} from "../editor-bridge"
import {documentThemeProperties} from "../document-theme-options"
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest"
import {webcrypto} from "node:crypto"
import {nothing} from "lit"
import {createAIProvider, type AIProviderStore} from "../ai-provider"
import {documentRecoveryMaxStalenessMs, documentRecoveryPollMs, documentRecoveryQuietMs, DomEditor} from "./dom-editor"
import {excludedMarkNames} from "../marks"
import {AppRibbon} from "./ribbon"
import {language, setLanguage} from "../site-language"
import {MediaSearchDialog} from "./media-search-dialog"
import {elementDragType, ribbonInsertionDragType} from "./insertion-menu"
import type {DomEditorToolbox} from "./toolbox"
import type {ElementStyleEditor} from "./element-style-editor"
import type {ShapeKeyboard} from "./shape-keyboard"
import type {MathKeyboard} from "./math-keyboard"
import type {LinkKeyboard} from "./link-keyboard"
import {DomEditorBreadcrumb, type DocumentTreeItem} from "./breadcrumb"
import type {RibbonButton} from "./ribbon-button"
import type {RibbonCombobox} from "./ribbon-combobox"
import type {RibbonMenu} from "./ribbon-menu"
import type {RibbonDrawer} from "./ribbon-drawer"
import type {RibbonTab} from "./ribbon-tab"
import type {OpenDocumentMenu} from "./open-document-menu"
import {
  captureSnapshotTextNodeRuns,
  editorFrameControlMessage,
  executeCompleteEvent,
  executeFailureEvent,
  aiEditReviewEvent,
  initializeEditorMessage,
  loadWidgetsMessage,
  markStateChangeEvent,
  presenceChangeEvent,
  documentHeadStateChangeEvent,
  undoStateChangeEvent,
  selectionChangeEvent,
  shapeKeyboardInputEvent,
  mathKeyboardTabEvent,
  type VersionHistoryState,
} from "../editor-bridge"
import {WEBWRITER_GENERATOR, emptyDocumentHeadState} from "../document-head"
import {INSTALLED_PACKAGES_STORAGE_KEY, PackageDocumentationTooLargeError, WebWriterPackageRegistry, packageDocumentationExcerpt, type WebWriterPackage} from "../packages"
import * as packageDependencies from "../package-dependencies"
import * as offlineBundler from "../offline-module-bundler"
import {LOCAL_PACKAGE_ROUTE_PREFIX} from "../local-package-worker"

// Linking the installed widget scripts would trace them on the CDN. Tests resolve an empty map at once.
vi.mock("../package-dependencies", async importOriginal => ({
  ...await importOriginal<typeof import("../package-dependencies")>(),
  resolvePackageDependencies: vi.fn(async(packages: WebWriterPackage[]) => ({entries: packages.flatMap(pkg => pkg.scripts), map: {}})),
}))
vi.mock("../live-session-recovery", () => ({
  LiveSessionRecovery: class { async finish() {} },
  listRecoveredSessions: vi.fn(async () => []),
  readRecoveredSession: vi.fn(async () => { throw new Error("No recovered session") }),
  deleteRecoveredSession: vi.fn(async () => {}),
}))
import {LocalPackageWorkerClient} from "../local-package-worker-client"
import {editorFrameOrigin} from "../frame-origins"
import {LiveSession} from "../live-session"
import {distributionTarget, emptyDistributionConfig, encodeDistributionConfig} from "../distribution.js"
import {readDistributionConfigs} from "../distribution-dom"
import {IncrementalPreviewRecorder} from "../live-session-incremental"
import {createLiveSessionReplayFile, readLiveSessionReplayFile} from "../live-session-replay"
import {LiveSessionReplayClient} from "../live-session-replay-client"
import * as liveRecovery from "../live-session-recovery"
import {createReplayWorkerHandler, type ReplayWorkerRequest, type ReplayWorkerResponse} from "../live-session-replay-worker"
import type {LiveSessionOverlay} from "./live-session-overlay"
import type {LiveSessionControls} from "./live-session-controls"
import {APP_SETTINGS_STORAGE_KEY, defaultAppSettings, formatShortcut, loadAppSettings, loadDocumentSettings, type AppSettings} from "../app-settings"
import * as recentDocumentStorage from "../recent-documents"
import * as documentRecoveryStorage from "../document-recovery"
import {
  ReplayTestWorker,
  completePendingPackageLoad,
  configureCloudStorage,
  createDomEditorHarness,
  demoPackage,
  dispatchMarkState,
  documentsSession,
  localPackageDirectory,
  seedRecoveryDraft,
} from "./dom-editor.test-utils"

const {
  mountedEditors,
  mockSaveSnapshot,
  wirePackageLoadCompletion,
  mountEditor,
  frameUpdate,
  setup,
  teardown,
} = createDomEditorHarness(vi)

beforeEach(() => setup())
afterEach(() => teardown())

describe("incremental frame replica", () => {
  it("passes the frame's insertion availability to the ribbon", async () => {
    const {editor, editorWindow} = await mountEditor()
    const select = async (unavailableInsertions: string[]) => {
      window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: {type: selectionChangeEvent,
        detail: {path: [], unavailableInsertions}}}))
      await editor.updateComplete
    }
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    await select(["element:table"])
    const unavailable = ribbon.unavailableInsertions
    expect(unavailable.has("element:table")).toBe(true)
    await select(["element:table"])
    expect(ribbon.unavailableInsertions).toBe(unavailable)
    await select([])
    expect(ribbon.unavailableInsertions.size).toBe(0)
  })

  it("keeps deeper widget chevrons and outline actions aligned with adjacent text-node paths", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    host.editorOpaque = true
    host.fileHandle = {}
    vi.spyOn(host, "isEditorMessage").mockReturnValue(true)
    const live = iframe.contentDocument!
    live.body.innerHTML = '<webwriter-timeline><webwriter-timeline-event><webwriter-timeline-event-title>Title</webwriter-timeline-event-title><webwriter-timeline-event-details><p>Details</p></webwriter-timeline-event-details></webwriter-timeline-event></webwriter-timeline>'
    const timeline = live.querySelector("webwriter-timeline")!
    const event = live.querySelector("webwriter-timeline-event")!
    const details = live.querySelector("webwriter-timeline-event-details")!
    timeline.prepend(live.createTextNode("\n"), live.createTextNode("\n"))
    event.prepend(live.createTextNode(""))
    details.prepend(live.createTextNode(""), live.createTextNode(" "))
    const html = live.body.innerHTML
    const publish = () => window.dispatchEvent(new MessageEvent("message", {
      source: iframe.contentWindow,
      data: frameUpdate(host, live),
    }))
    const selectParagraph = (eventIndex: number) => host.selectionPath = [
      {path: [], name: "Document"}, {path: [0], name: "Timeline"},
      {path: [0, eventIndex], name: "Timeline Event"},
      {path: [0, eventIndex, 2], name: "Timeline Event Details"},
      {path: [0, eventIndex, 2, 2], name: "Paragraph"},
    ]
    publish()
    selectParagraph(2)
    await editor.updateComplete
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    await breadcrumb.updateComplete
    const toggle = (name: string) => breadcrumb.shadowRoot!.querySelector<HTMLButtonElement>(`.separator-trigger[aria-label="Show ${name} tree"]`)
    expect(toggle("Timeline Event")).not.toBeNull()
    expect(toggle("Timeline Event Details")).not.toBeNull()
    expect(toggle("Paragraph")).toBeNull()
    expect(host.editorBody.children[0].childNodes.length).toBe(timeline.childNodes.length)
    toggle("Timeline Event")!.click()
    await editor.updateComplete
    await breadcrumb.updateComplete
    const menu = breadcrumb.shadowRoot!.querySelector<RibbonMenu>("#document-tree")!
    expect(menu.groups[0].buttons.map(button => typeof button === "string" ? button : button.action))
      .toEqual(["outline:0,2,1", "outline:0,2,2"])
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    await menu.updateComplete
    menu.shadowRoot!.querySelector<HTMLButtonElement>('[data-action="outline:0,2,2"]')!.click()
    expect(execute).toHaveBeenCalledWith({type: "selectNode", path: [0, 2, 2]})

    // An empty text node changes live paths without changing serialized HTML.
    ;(timeline.firstChild as Text).splitText(0)
    expect(live.body.innerHTML).toBe(html)
    publish()
    selectParagraph(3)
    await editor.updateComplete
    await breadcrumb.updateComplete
    expect(host.documentTree.children[0].children[0].path).toEqual([0, 3])
    expect(toggle("Timeline Event")).not.toBeNull()
    expect(toggle("Timeline Event Details")).not.toBeNull()
  })

  it("updates text and geometry without parsing or rebuilding the outline, and ignores duplicate updates", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    host.editorOpaque = true
    host.fileHandle = {}
    host.documentTreeObserver.disconnect()
    vi.spyOn(host, "isEditorMessage").mockReturnValue(true)
    const source = iframe.contentDocument!
    source.body.innerHTML = '<p arbitrary="keep">Before<!--keep--></p>'
    const publish = (message = frameUpdate(host, source)) => {
      window.dispatchEvent(new MessageEvent("message", {source: iframe.contentWindow, data: message}))
      return message
    }
    publish()
    host.editorDocument = null
    const initialTree = host.documentTree
    const tree = vi.spyOn(host, "buildDocumentTree")
    const canonical = vi.spyOn(host, "authoredDocumentSnapshot")
    const parse = vi.spyOn(DOMParser.prototype, "parseFromString")
    ;(source.querySelector("p")!.firstChild as Text).data = "Changed"
    const message = publish()
    expect(host.editorBody.textContent).toBe("Changed")
    expect(host.editorBody.children[0].getAttribute("arbitrary")).toBe("keep")
    expect(host.editorBody.children[0].childNodes[1]).toMatchObject({nodeType: 8, textContent: "keep"})
    expect(host.documentTree).toBe(initialTree)
    expect(tree).not.toHaveBeenCalled()
    expect(canonical).not.toHaveBeenCalled()
    const sequence = host.documentChangeSequence
    publish(message)
    expect(host.documentChangeSequence).toBe(sequence)
    source.querySelector<HTMLElement>("p")!.style.left = "15px"
    publish()
    expect(host.editorBody.children[0].getAttribute("style")).toContain("15px")
    expect(tree).not.toHaveBeenCalled()
    expect(parse).not.toHaveBeenCalled()
    // A structural update only marks the outline stale. The breadcrumb then
    // reads its own entries, and the whole outline waits for a reader.
    source.body.append(source.createElement("custom-widget"))
    publish()
    expect(tree).not.toHaveBeenCalled()
    await editor.updateComplete
    expect(tree.mock.calls).toEqual([[[[]]]])
    expect(host.documentTree).not.toBe(initialTree)
    expect(tree).toHaveBeenCalledTimes(2)
    expect(host.documentTree.children.map((item: DocumentTreeItem) => item.name)).toEqual(["Paragraph", "Widget"])
    expect(tree).toHaveBeenCalledTimes(2)
    expect(host.editorDocument).toBeNull()
  })

  const outlineFixtures = {
    document: ["", `<section><ul><li><p>a</p></li></ul><aside></aside><div><footer></footer></div><div class="note"><p>n</p></div></section>`
      + `<p>text <b>bold <span>x</span><custom-inline></custom-inline></b><i></i></p>`
      + `<figure><img src="a.png"><figcaption>cap</figcaption></figure>`
      + `<figure><blockquote><header></header><p>q</p></blockquote></figure>`
      + `<figure><p>one</p><p>two</p></figure>`
      + `<table><thead><tr><th><p>head</p></th></tr></thead><tbody><tr><td></td><td><p>cell</p></td></tr>`
      + `<tr><td><table><tbody><tr><td><p>nested</p></td></tr></tbody></table></td><td><aside></aside></td></tr></tbody>`
      + `<tfoot><tr><td><footer></footer><img></td></tr></tfoot></table>`
      + `<details><summary>s</summary><p>d</p></details>`
      + `<div class="ww-popup"><button popovertarget="pop">Open</button><div id="pop" popover><p>in</p></div><p>beside</p></div>`
      + `<div class="ww-popup"><button popovertarget="far">Far</button></div>`
      + `<img src="map.png" usemap="#m"><map name="m"><area popovertarget="spot"></map>`
      + `<div id="spot" popover><p>spot</p></div>`
      + `<blockquote><header></header><nav></nav></blockquote>`
      + `<custom-widget><p>slot</p><script type="application/json">{}</script></custom-widget>`
      + `<main><article><h2>t</h2><section></section></article></main>`
      + `<div id="far" class="ww-popup-content" popover><section><p>far</p></section></div><p>last</p>`],
    slides: ["ww-slides", `<div class="ww-slides-viewport"><section class="ww-slide"><h2>S</h2><aside></aside><nav class="ww-slide-directions"></nav></section>`
      + `<section class="ww-slide"></section></div><nav class="ww-slides-navigation"></nav>`],
    board: ["ww-board", `<section class="ww-board-group"><h2>G</h2><section class="ww-board-column"><h2>C</h2>`
      + `<article class="ww-board-card"><p>card</p><footer></footer></article></section></section><section class="ww-board-column"></section>`],
    canvas: ["ww-canvas", `<div class="ww-canvas-starting-view"></div><p>a</p><div><p>b</p></div>`
      + `<figure><img src="a.png"></figure><blockquote><p>q</p><aside></aside></blockquote>`],
    template: ["", `<!--keep--><demo-deck role="document"><section><p>one</p><aside></aside></section><p>two <b>bold</b></p></demo-deck>`],
  }

  it.each(Object.keys(outlineFixtures).flatMap(name => [[name, false], [name, true]] as const))(
    "answers breadcrumb entries of a %s like its whole outline (isolated frame: %s)", async (name, isolated) => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const source = iframe.contentDocument!
    const [layout, content] = outlineFixtures[name as keyof typeof outlineFixtures]
    source.body.className = layout
    source.body.innerHTML = content
    if(isolated) {
      host.editorOpaque = true
      vi.spyOn(host, "isEditorMessage").mockReturnValue(true)
      window.dispatchEvent(new MessageEvent("message", {source: iframe.contentWindow, data: frameUpdate(host, source)}))
      host.editorDocument = null
    }
    else host.documentTreeObserver.disconnect()
    const whole = host.buildDocumentTree() as DocumentTreeItem
    const find = (item: DocumentTreeItem, path: number[]): DocumentTreeItem | null => item.path.join() === path.join() ? item
      : item.children.reduce<DocumentTreeItem | null>((match, child) => match ?? find(child, path), null)
    const facts = (item: DocumentTreeItem | null | undefined) => item ? {sections: item.sections ?? [], children: item.children.length > 0} : null
    const paths: number[][] = []
    const collect = (element: {childNodes: ArrayLike<{nodeType: number}>}, path: number[]) => Array.from(element.childNodes).forEach((child, index) => {
      if(child.nodeType !== 1) return
      paths.push([...path, index])
      collect(child as unknown as Element, [...path, index])
    })
    collect(host.editorBody, [])
    expect(paths.length).toBeGreaterThan(5)
    if(name === "template") expect(whole.path).toEqual([1])
    else if(name !== "document") expect(whole.name).toBe(({slides: "Slides", board: "Board", canvas: "Canvas"} as Record<string, string>)[name])
    const tree = vi.spyOn(host, "buildDocumentTree")
    const answer = (path: number[], entries: number[][]) => {
      host.selectionPath = entries.map(entry => ({path: entry, name: ""}))
      const items = host.breadcrumbPathItems() as DocumentTreeItem[]
      for(const entry of entries) {
        expect({path: entry, facts: facts(items.find(item => item.path.join() === entry.join()))})
          .toEqual({path: entry, facts: facts(find(whole, entry))})
      }
      return path
    }
    const ancestors = (path: number[]) => Array.from({length: path.length + 1}, (_, length) => path.slice(0, length))
    const plain = paths.filter(path => !host.pathCrossesPopup(path))

    // The entries of a selection, with earlier answers kept as selections move.
    host.invalidateDocumentTree()
    for(const path of plain) answer(path, ancestors(path))
    // One entry alone, reached through ancestors that are not entries.
    for(const path of plain) {
      host.invalidateDocumentTree()
      answer(path, [path])
    }
    expect(tree.mock.calls.length).toBeGreaterThan(plain.length)
    expect(tree.mock.calls.every(([targets]) => Array.isArray(targets))).toBe(true)

    // Popup parts are listed away from where they are authored: only the whole outline places them.
    const popups = paths.filter(path => host.pathCrossesPopup(path))
    expect(popups.length > 0).toBe(name === "document")
    for(const path of popups) {
      host.invalidateDocumentTree()
      tree.mockClear()
      answer(path, ancestors(path))
      expect(tree.mock.calls).toEqual([[]])
    }
  })

  it("keeps breadcrumb chevrons and sections current across structural updates, and builds the outline when it opens", async () => {
    const {editor, iframe, editorWindow} = await mountEditor()
    const host = editor as any
    host.editorOpaque = true
    host.fileHandle = {}
    vi.spyOn(host, "isEditorMessage").mockReturnValue(true)
    const source = iframe.contentDocument!
    source.body.innerHTML = "<blockquote><p>Quote</p></blockquote><ul><li></li></ul><p>Tail</p>"
    const publish = async () => {
      window.dispatchEvent(new MessageEvent("message", {source: iframe.contentWindow, data: frameUpdate(host, source)}))
      await editor.updateComplete
      await breadcrumb.updateComplete
    }
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    await publish()
    host.editorDocument = null
    window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: {type: selectionChangeEvent, detail: {path: [
      {path: [], name: "Document", icon: "Document"},
      {path: [1], name: "List", icon: "List"},
      {path: [1, 0], name: "List Item", icon: "Lists"},
    ]}}}))
    await editor.updateComplete
    await breadcrumb.updateComplete
    const tree = vi.spyOn(host, "buildDocumentTree")
    const toggles = () => Array.from(breadcrumb.shadowRoot!.querySelectorAll(".separator-trigger"), toggle => toggle.getAttribute("aria-label"))
    const sections = () => Array.from(breadcrumb.shadowRoot!.querySelectorAll<HTMLElement>(".section-item"), section => section.dataset.sectionPath)
    expect(toggles()).toEqual(["Show Document tree", "Show List tree"])
    expect(sections()).toEqual([])
    const items = breadcrumb.pathItems

    // Typing changes no structure: nothing is read again.
    ;(source.querySelector("p")!.firstChild as Text).data = "Quoted"
    await publish()
    expect(tree).not.toHaveBeenCalled()
    expect(breadcrumb.pathItems).toBe(items)

    // An edit elsewhere leaves the entries as they were, so the breadcrumb is not updated.
    source.body.append(source.createElement("p"))
    await publish()
    expect(tree.mock.calls).toEqual([[[[], [1], [1, 0]]]])
    expect(breadcrumb.pathItems).toBe(items)
    expect(breadcrumb.tree).toBeNull()

    // The selected item gains a child and an empty section.
    const item = source.querySelector("li")!
    item.append(source.createElement("p"), source.createElement("blockquote"))
    await publish()
    expect(breadcrumb.pathItems).not.toBe(items)
    expect(toggles()).toEqual(["Show Document tree", "Show List tree", "Show List Item tree"])
    expect(sections()).toEqual(["1,0,1"])
    item.querySelector("p")!.remove()
    await publish()
    expect(toggles()).toEqual(["Show Document tree", "Show List tree"])
    expect(sections()).toEqual(["1,0,0"])
    expect(tree.mock.calls.every(([targets]) => Array.isArray(targets))).toBe(true)

    // Opening the outline builds it, once, from the document as it is now.
    tree.mockClear()
    breadcrumb.shadowRoot!.querySelectorAll<HTMLButtonElement>(".separator-trigger")[0].click()
    expect(tree.mock.calls).toEqual([[]])
    await editor.updateComplete
    await breadcrumb.updateComplete
    expect(breadcrumb.treeOpen).toBe(true)
    expect(breadcrumb.tree!.children.map(child => child.name)).toEqual(["Paragraph", "List", "Paragraph", "Paragraph"])
    expect(breadcrumb.tree!.children[1].children[0].sections).toEqual([expect.objectContaining({path: [1, 0, 0], type: "blockquote"})])
    const menu = breadcrumb.shadowRoot!.querySelector<RibbonMenu>("#document-tree")!
    expect(menu.groups[0].buttons.map(button => typeof button === "string" ? button : button.action))
      .toEqual(["outline:0,0", "outline:1", "outline:2", "outline:3"])
    expect(tree).toHaveBeenCalledOnce()

    // An authored change closes the popup, and the stale outline is dropped.
    source.body.append(source.createElement("hr"))
    await publish()
    expect(breadcrumb.treeOpen).toBe(false)
    expect(breadcrumb.tree).toBeNull()
    expect(tree.mock.calls.slice(1).every(([targets]) => Array.isArray(targets))).toBe(true)
  })

  it("rebuilds an open outline at most once per frame", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    iframe.contentDocument!.body.innerHTML = "<p>One</p>"
    await new Promise(resolve => setTimeout(resolve, 0))
    await editor.updateComplete
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    await breadcrumb.updateComplete
    breadcrumb.shadowRoot!.querySelector<HTMLButtonElement>(".separator-trigger")!.click()
    await editor.updateComplete
    await breadcrumb.updateComplete
    const opened = breadcrumb.tree
    expect(opened!.children.map(child => child.name)).toEqual(["Paragraph"])
    const tree = vi.spyOn(host, "buildDocumentTree")
    const frames: FrameRequestCallback[] = []
    const request = vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => frames.push(callback))
    const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {})
    try {
      // Changes that leave the popup open, such as editor-owned nodes.
      host.documentTreeObserver.disconnect()
      iframe.contentDocument!.body.append(iframe.contentDocument!.createElement("ul"))
      for(let update = 0; update < 3; update++) host.invalidateDocumentTree()
      await editor.updateComplete
      expect(frames).toHaveLength(1)
      expect(tree.mock.calls.every(([targets]) => Array.isArray(targets))).toBe(true)
      expect(breadcrumb.tree).toBe(opened)
      tree.mockClear()
      frames[0](0)
      expect(tree.mock.calls).toEqual([[]])
      await editor.updateComplete
      expect(breadcrumb.tree!.children.map(child => child.name)).toEqual(["Paragraph", "List"])

      // A frame still pending when the editor goes away is cancelled.
      host.invalidateDocumentTree()
      expect(frames).toHaveLength(2)
      editor.remove()
      expect(cancel).toHaveBeenCalledWith(2)
    }
    finally {
      request.mockRestore()
      cancel.mockRestore()
    }
  })

  it("rebuilds the live document tree for authored structure and presentation changes, not selection", async () => {
    const {editor, iframe, editorWindow} = await mountEditor()
    const host = editor as any
    vi.spyOn(host, "isEditorMessage").mockReturnValue(true)
    const tree = vi.spyOn(host, "buildDocumentTree")
    const select = () => window.dispatchEvent(new MessageEvent("message", {
      source: editorWindow,
      data: {type: selectionChangeEvent, detail: {path: [{path: [], name: "Document"}]}},
    }))
    const flushMutations = () => new Promise(resolve => setTimeout(resolve, 0))
    await flushMutations()
    tree.mockClear()

    select()
    expect(tree).not.toHaveBeenCalled()

    iframe.contentDocument!.body.classList.add("ww-canvas")
    await flushMutations()
    expect(tree).toHaveBeenCalled()
    expect(host.documentTree.name).toBe("Canvas")

    const presentations = tree.mock.calls.length
    iframe.contentDocument!.body.append(iframe.contentDocument!.createElement("custom-widget"))
    await flushMutations()
    expect(tree.mock.calls.length).toBeGreaterThan(presentations)
    expect(host.documentTree.children.map((item: DocumentTreeItem) => item.name)).toEqual(["Paragraph", "Widget"])
    const structuralChange = tree.mock.calls.length
    select()
    expect(tree).toHaveBeenCalledTimes(structuralChange)
  })

  it("reuses canonical comparisons only for an immutable opaque snapshot", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const first = host.authoredDocumentSnapshot(true)
    const clone = vi.spyOn(host.editorDocument.documentElement, "cloneNode")
    expect(host.authoredDocumentSnapshot(true)).toBe(first)
    expect(clone).not.toHaveBeenCalled()
    host.editorDocument = new DOMParser().parseFromString('<p>New</p>', "text/html")
    expect(host.authoredDocumentSnapshot(true)).not.toBe(first)
    // Ordinary live-DOM callers never use a cached comparison.
    host.editorDocument.body.querySelector("p").textContent = "Direct edit"
    expect(host.authoredDocumentSnapshot()).toContain("Direct edit")
  })
})

describe("guided tour", () => {
  const flushTour = async(editor: DomEditor) => {
    await new Promise(resolve => setTimeout(resolve, 0))
    await editor.updateComplete
  }
  const tour = (editor: DomEditor) => editor.shadowRoot!.querySelector<HTMLElement>("guided-tour")
  const reenable = async(editor: DomEditor) => {
    editor.shadowRoot!.querySelector("app-ribbon")!.dispatchEvent(new CustomEvent("app-settings-change", {
      detail: {...(editor as any).settings, showGuidedTour: true}, bubbles: true, composed: true,
    }))
    await editor.updateComplete
  }
  const flushMutations = () => new Promise(resolve => setTimeout(resolve, 0))

  it("shows after the initial frame is ready, and dismissal persists across reload", async() => {
    const {editor} = await mountEditor()
    await flushTour(editor)
    expect(tour(editor)).not.toBeNull()

    tour(editor)!.shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="Dismiss tour"]')!.click()
    await editor.updateComplete
    expect(tour(editor)).toBeNull()
    expect(loadAppSettings().showGuidedTour).toBe(false)

    const reloaded = await mountEditor()
    await flushTour(reloaded.editor)
    expect(tour(reloaded.editor)).toBeNull()
  })

  it("can be reenabled from app settings", async() => {
    const {editor} = await mountEditor(editor => {
      Object.assign(editor, {settings: {...(editor as any).settings, showGuidedTour: false}})
    })
    await flushTour(editor)
    expect(tour(editor)).toBeNull()
    await reenable(editor)
    expect(tour(editor)).not.toBeNull()
    expect(loadAppSettings().showGuidedTour).toBe(true)
  })

  it("dismisses on authored text, attribute, custom element, head, and template edits", async() => {
    const {editor, iframe} = await mountEditor()
    await flushTour(editor)
    const doc = iframe.contentDocument!
    doc.querySelector("p")!.textContent = "Initial text"
    await flushMutations()
    const mutate = async(change: () => void) => {
      await reenable(editor)
      expect(tour(editor)).not.toBeNull()
      change()
      await flushMutations()
      await editor.updateComplete
      expect(tour(editor)).toBeNull()
    }

    await mutate(() => { doc.querySelector("p")!.firstChild!.textContent = "Edited" })
    await mutate(() => { doc.querySelector("p")!.setAttribute("title", "Authored") })
    await mutate(() => { doc.body.append(doc.createElement("custom-element")) })
    await mutate(() => { doc.head.append(doc.createElement("meta")) })
    const template = doc.createElement("template")
    doc.body.append(template)
    await flushMutations()
    // The template itself is authored content, so reenable after inserting it.
    await mutate(() => { template.content.append(doc.createTextNode("Template content")) })
  })

  it("stays open for editor markers and widget shadow mutations", async() => {
    const {editor, iframe} = await mountEditor()
    const doc = iframe.contentDocument!
    const widget = doc.createElement("custom-widget")
    const shadow = widget.attachShadow({mode: "open"})
    doc.body.append(widget)
    await flushMutations()
    await reenable(editor)
    expect(tour(editor)).not.toBeNull()

    doc.querySelector("p")!.classList.add("◆selection")
    await flushMutations()
    await editor.updateComplete
    expect(tour(editor)).not.toBeNull()

    shadow.append(doc.createElement("span"))
    await flushMutations()
    await editor.updateComplete
    expect(tour(editor)).not.toBeNull()
  })

  it("dismisses when an opaque frame publishes an authored snapshot change", async() => {
    const {editor, iframe} = await mountEditor()
    await flushTour(editor)
    const host = editor as any
    host.editorOpaque = true
    vi.spyOn(host, "isEditorMessage").mockReturnValue(true)
    window.dispatchEvent(new MessageEvent("message", {
      source: iframe.contentWindow,
      data: frameUpdate(host, host.editorDocument),
    }))
    await editor.updateComplete
    expect(tour(editor)).not.toBeNull()

    const html = '<html><head></head><body><p>Authored snapshot edit</p></body></html>'
    window.dispatchEvent(new MessageEvent("message", {
      source: iframe.contentWindow,
      data: frameUpdate(host, html),
    }))
    await editor.updateComplete
    expect(tour(editor)).toBeNull()
    expect(loadAppSettings().showGuidedTour).toBe(false)
  })
})


describe("DomEditor document loading", () => {
  it("opens a curated example as an editable local copy and rejects unknown examples", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    history.replaceState(null, "", "/editor/?example=heartburn")
    vi.spyOn(WebWriterPackageRegistry.prototype, "getPackage").mockImplementation(async ({name, version}) => {
      const tagName = name === "@webwriter/chemlab" ? "webwriter-chemlab" : "webwriter-quiz"
      const script = `https://cdn.jsdelivr.net/npm/${name}@${version}/dist/widgets/${tagName}.js`
      return {...demoPackage, name, version, scripts: [script], members: [{...demoPackage.members[0], tagName, scriptUrl: script}]}
    })
    const reload = vi.spyOn(host, "reloadDocument")
    vi.spyOn(host, "waitForEditorWindow").mockResolvedValue(undefined)
    vi.spyOn(host, "focusEditor").mockImplementation(() => {})
    await host.restoreExampleDocument("heartburn", Promise.resolve())
    expect(reload).toHaveBeenCalledWith(expect.stringContaining("<webwriter-chemlab"), false, null, false,
      {beforeSwitch: expect.any(Function)})
    expect(host.frameDocumentHTML).toContain('data-ww-theme="base"')
    expect(host.frameDocumentHTML).not.toContain('src="https://cdn.jsdelivr.net/npm/@webwriter/chemlab@2.0.0/dist/widgets/webwriter-chemlab.js"')
    expect(host.installedPackages.map((pkg: WebWriterPackage) => pkg.name)).toEqual(["@webwriter/chemlab"])
    expect(host.fileName).toBe("Can water ease heartburn?")
    expect(host.fileHandle).toBeNull()
    expect(host.backendDocumentId).toBeNull()
    const error = vi.spyOn(host, "reportFileError").mockImplementation(() => {})
    await host.restoreExampleDocument("../other.html", Promise.resolve())
    expect(error).toHaveBeenCalledWith(expect.objectContaining({message: "This example could not be found."}))
    expect(reload).toHaveBeenCalledOnce()
    host.updateDocumentURL(null)
    expect(new URL(location.href).searchParams.has("example")).toBe(false)
  })

  it("discards a curated example when the user leaves its link during startup", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    history.replaceState(null, "", "/editor/?example=heartburn")
    vi.spyOn(WebWriterPackageRegistry.prototype, "getPackage").mockResolvedValue(demoPackage)
    const reload = vi.spyOn(host, "reloadDocument").mockResolvedValue(undefined)
    let ready!: () => void
    const startup = new Promise<void>(resolve => {ready = resolve})
    const opening = host.restoreExampleDocument("heartburn", startup)
    history.replaceState(null, "", "/editor/")
    ready()
    await opening
    expect(reload).not.toHaveBeenCalled()
    expect(host.linkedDocumentLoading).toBe(false)
  })

  it.each(["canvas", "slides", "board"])("keeps a curated example's authored layout for an older %s link", async layout => {
    const {editor} = await mountEditor()
    const host = editor as any
    history.replaceState(null, "", `/editor/?example=food-chains&layout=${layout}`)
    vi.spyOn(WebWriterPackageRegistry.prototype, "getPackage").mockResolvedValue(demoPackage)
    const reload = vi.spyOn(host, "reloadDocument").mockResolvedValue(undefined)
    vi.spyOn(host, "focusEditor").mockImplementation(() => {})
    await host.restoreExampleDocument("food-chains", Promise.resolve())
    expect(reload).toHaveBeenCalledOnce()
    const source = new DOMParser().parseFromString(reload.mock.calls[0][0] as string, "text/html")
    expect(source.body.className).toBe("ww-canvas")
    expect(source.querySelector("webwriter-advance-organizer")).not.toBeNull()
    host.updateDocumentURL(null)
    expect(new URL(location.href).searchParams.has("layout")).toBe(false)
  })

  it("does not show a spinner while the initial empty preset is loading", async () => {
    const editor = new DomEditor()
    mountedEditors.add(editor)
    Object.assign(editor, {frameStarted: true})
    document.body.append(editor)
    await editor.updateComplete
    const iframe = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.editor-frame")!
    vi.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(() => {})
    iframe.dispatchEvent(new Event("load"))
    await editor.updateComplete

    expect(editor.shadowRoot!.querySelector(".document-loading")).toBeNull()
    expect(editor.shadowRoot!.querySelector(".document-stage")!.getAttribute("aria-busy")).toBe("false")
    completePendingPackageLoad(editor)
    await (editor as any).packageLoadPromise
  })

  it.each(["local:stored", "http://localhost:5678/api/documents/lesson"])("fetches a startup ?open document before packages and history finish, then initializes one populated frame: %s", async reference => {
    history.replaceState({}, "", `/?open=${encodeURIComponent(reference)}`)
    const editor = new DomEditor()
    const host = editor as any
    mountedEditors.add(editor)
    const source = '<figure><!--keep--><demo-widget data-answer="42"></demo-widget><p>Linked lesson</p></figure>'
    const file = new File([source], "Lesson.html")
    const read = vi.spyOn(file, "text")
    const handle = {name: file.name, getFile: vi.fn().mockResolvedValue(file), createWritable: vi.fn(), queryPermission: vi.fn().mockResolvedValue("granted")}
    vi.spyOn(recentDocumentStorage, "readLocalDocumentReference").mockResolvedValue({id: "stored", kind: "local", title: file.name, openedAt: 1, handle})
    let historyReady!: () => void
    vi.spyOn(recentDocumentStorage, "readRecentDocuments").mockReturnValue(new Promise(resolve => { historyReady = () => resolve([]) }))
    const getDocument = vi.fn().mockResolvedValue({id: "lesson", title: "Lesson", format: "html", content: source})
    const login = vi.spyOn(host, "loginToBackend").mockImplementation(async () => {
      host.backendClient = {apiBaseUrl: "http://localhost:5678/api", getDocument}
    })
    vi.spyOn(host, "rememberOpenedDocument").mockResolvedValue({id: "stored", kind: "local"})
    const initializeFrame = host.initializeEditorFrame.bind(host)
    const postToEditor = vi.spyOn(host, "postToEditor")
    const initialize = vi.spyOn(host as {initializeEditorFrame(iframe: HTMLIFrameElement): void}, "initializeEditorFrame").mockImplementation(iframe => {
      vi.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(() => {})
      initializeFrame(iframe)
    })
    let restored!: () => void
    const pkg = {...demoPackage, scripts: [], styles: []}
    vi.spyOn(host.localPackageManager, "restore").mockReturnValue(new Promise(resolve => { restored = () => resolve([pkg]) }))
    let catalogReady!: () => void
    vi.mocked(WebWriterPackageRegistry.prototype.search).mockReturnValue(new Promise(resolve => { catalogReady = () => resolve([]) }))
    document.body.append(editor)
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector("iframe.editor-frame")).toBeNull()
    expect(editor.shadowRoot!.querySelector(".document-loading")).not.toBeNull()
    expect(editor.shadowRoot!.querySelector(".document-stage")!.getAttribute("aria-busy")).toBe("true")
    if(reference.startsWith("local:")) {
      await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
      expect(login).not.toHaveBeenCalled()
    }
    else await vi.waitFor(() => expect(getDocument).toHaveBeenCalledWith("lesson"))
    expect(editor.shadowRoot!.querySelector("iframe.editor-frame")).toBeNull()

    restored()
    await vi.waitFor(() => expect(editor.shadowRoot!.querySelector("iframe.editor-frame")).not.toBeNull())
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".document-loading")).not.toBeNull()
    const iframe = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.editor-frame")!
    expect(iframe.srcdoc).toContain(source)
    expect(host.installedPackages).toEqual([pkg])
    expect(host.frameRevision).toBe(0)
    await vi.waitFor(() => expect(initialize).toHaveBeenCalledOnce())
    expect(postToEditor).toHaveBeenCalledWith(expect.objectContaining({type: initializeEditorMessage, accessibilityReviewEnabled: true}))
    expect(editor.shadowRoot!.querySelector(".document-loading")).not.toBeNull()
    completePendingPackageLoad(editor)
    await host.packageLoadPromise
    await vi.waitFor(() => expect(editor.shadowRoot!.querySelector(".document-loading")).toBeNull())
    expect(initialize).toHaveBeenCalledOnce()
    expect(editor.shadowRoot!.querySelector("iframe.editor-frame")).toBe(iframe)
    expect(editor.shadowRoot!.querySelector<HTMLElement>(".document-layouts-panel")!.inert).toBe(true)
    historyReady()
    catalogReady()
    await host.recentDocumentsReady
  })

  it("keeps the spinner visible through linked document lookup and clears it on failure", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    let lookup!: (value: null) => void
    vi.spyOn(recentDocumentStorage, "readLocalDocumentReference").mockReturnValue(new Promise(resolve => { lookup = resolve }))
    vi.spyOn(host, "reportFileError").mockImplementation(() => {})
    const restoring = host.restoreLinkedDocument("local:missing")
    await vi.waitFor(() => expect(recentDocumentStorage.readLocalDocumentReference).toHaveBeenCalledWith("missing"))
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".document-loading")).not.toBeNull()
    lookup(null)
    await restoring
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".document-loading")).toBeNull()
  })

  it.each(["URL changed", "disconnected", "storage changed"])("discards a fetched startup document when %s", async cancellation => {
    history.replaceState({}, "", "/?open=http%3A%2F%2Flocalhost%3A5678%2Fapi%2Fdocuments%2Flesson")
    const editor = new DomEditor()
    const host = editor as any
    mountedEditors.add(editor)
    let fetched!: (value: unknown) => void
    const getDocument = vi.fn().mockReturnValue(new Promise(resolve => { fetched = resolve }))
    vi.spyOn(host, "loginToBackend").mockImplementation(async () => {
      host.backendClient = {apiBaseUrl: "http://localhost:5678/api", getDocument}
    })
    let restored!: () => void
    vi.spyOn(host.localPackageManager, "restore").mockReturnValue(new Promise(resolve => { restored = () => resolve([]) }))
    vi.spyOn(console, "error").mockImplementation(() => {})
    const reload = vi.spyOn(host, "reloadDocument")
    document.body.append(editor)
    await vi.waitFor(() => expect(getDocument).toHaveBeenCalledOnce())
    if(cancellation === "disconnected") editor.remove()
    else if(cancellation === "URL changed") host.updateDocumentURL(null)
    else host.backendClient = null
    fetched({id: "lesson", title: "Lesson", format: "html", content: "<p>Stale lesson</p>"})
    restored()
    await vi.waitFor(() => expect(host.linkedDocumentLoading).toBe(false))
    await editor.updateComplete
    expect(reload).not.toHaveBeenCalled()
    expect(host.frameDocumentHTML).toBeNull()
    if(cancellation === "disconnected") expect(editor.shadowRoot!.querySelector("iframe.editor-frame")).toBeNull()
    else await vi.waitFor(() => expect(editor.shadowRoot!.querySelector("iframe.editor-frame")).not.toBeNull())
    if(cancellation === "storage changed") expect(host.fileError).toContain("storage connection changed")
  })

  it("starts a usable empty frame after an invalid startup link and package restoration", async () => {
    history.replaceState({}, "", "/?open=invalid")
    const editor = new DomEditor()
    const host = editor as any
    mountedEditors.add(editor)
    let restored!: () => void
    vi.spyOn(host.localPackageManager, "restore").mockReturnValue(new Promise(resolve => { restored = () => resolve([]) }))
    vi.spyOn(console, "error").mockImplementation(() => {})
    const initializeFrame = host.initializeEditorFrame.bind(host)
    vi.spyOn(host as {initializeEditorFrame(iframe: HTMLIFrameElement): void}, "initializeEditorFrame").mockImplementation(iframe => {
      wirePackageLoadCompletion(iframe.contentWindow!)
      initializeFrame(iframe)
    })
    document.body.append(editor)
    await editor.updateComplete
    expect(host.fileError).toBe("The document link is invalid.")
    expect(editor.shadowRoot!.querySelector("iframe.editor-frame")).toBeNull()
    restored()
    await vi.waitFor(() => expect(host.editorWindow).not.toBeNull())
    await host.packageLoadPromise
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".document-loading")).toBeNull()
    expect(editor.shadowRoot!.querySelector(".file-error")!.textContent).toContain("The document link is invalid.")
  })

  it("shows a spinner through a local file read and frame resource loading", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    let read!: (source: string) => void
    const file = new File([], "lesson.html")
    vi.spyOn(file, "text").mockReturnValue(new Promise(resolve => { read = resolve }))
    const handle = {name: file.name, getFile: vi.fn().mockResolvedValue(file)}
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([handle]))
    vi.spyOn(host, "rememberOpenedDocument").mockResolvedValue({id: "lesson", kind: "local"})
    vi.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(() => {})

    const opening = host.openDocument()
    await vi.waitFor(() => expect(editor.shadowRoot!.querySelector(".document-loading")).not.toBeNull())
    const overlay = editor.shadowRoot!.querySelector(".document-loading")!
    expect(overlay.getAttribute("role")).toBe("status")
    expect(overlay.getAttribute("aria-label")).toBe("Loading document")
    expect(editor.shadowRoot!.querySelector(".document-stage")!.getAttribute("aria-busy")).toBe("true")
    expect(iframe.contentDocument!.querySelector(".document-loading")).toBeNull()

    read("<p>Loaded lesson</p>")
    await vi.waitFor(() => expect(host.frameRevision).toBe(1))
    await editor.updateComplete
    editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.editor-frame")!.dispatchEvent(new Event("load"))
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".document-loading")).not.toBeNull()
    completePendingPackageLoad(editor)
    await opening
    await editor.updateComplete

    expect(editor.shadowRoot!.querySelector(".document-loading")).toBeNull()
    expect(editor.shadowRoot!.querySelector(".document-stage")!.getAttribute("aria-busy")).toBe("false")
  })

  it.each(["local", "cloud"])("installs a %s file's missing widgets before revealing its document", async location => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const retained = {...demoPackage, name: "@webwriter/retained", scripts: [], members: []}
    host.installedPackages = [retained]
    const content = `<section data-authored="keep"><!--keep--><webwriter-demo answer="42"><span>Authored content</span></webwriter-demo><unknown-element></unknown-element></section>`
    const source = `<html><head><script type="module" src="${demoPackage.scripts[0]}"></script></head><body>${content}</body></html>`
    let resolved!: (pkg: WebWriterPackage) => void
    const getPackage = vi.spyOn(host.packageRegistry, "getPackage").mockReturnValue(new Promise(resolve => { resolved = resolve }))
    const file = new File([source], "lesson.html")
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([{name: file.name, getFile: async() => file}]))
    vi.spyOn(host, "rememberOpenedDocument").mockResolvedValue({id: "lesson", kind: "local"})
    host.backendClient = {getDocument: vi.fn().mockResolvedValue({id: "lesson", title: "Lesson", format: "html", content: source})}
    const post = vi.spyOn(host, "postToEditor").mockImplementation(() => {})

    const opening = location === "local" ? host.openDocument() : host.openBackendDocument("lesson")
    await vi.waitFor(() => expect(getPackage).toHaveBeenCalledWith({name: demoPackage.name, version: demoPackage.version}))
    await editor.updateComplete
    expect(host.frameRevision).toBe(0)
    expect(iframe.contentDocument!.querySelector("webwriter-demo")).toBeNull()
    expect(iframe.classList.contains("loading")).toBe(true)
    expect(getComputedStyle(iframe).visibility).toBe("hidden")
    expect(iframe.inert).toBe(true)
    expect(editor.shadowRoot!.querySelector(".document-loading")).not.toBeNull()

    resolved(demoPackage)
    await vi.waitFor(() => expect(host.frameRevision).toBe(1))
    await editor.updateComplete
    const loadedFrame = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.editor-frame")!
    loadedFrame.dispatchEvent(new Event("load"))
    await vi.waitFor(() => expect(post).toHaveBeenCalledWith(expect.objectContaining({
      type: loadWidgetsMessage, packages: [retained, demoPackage], requestId: expect.any(String),
    })))
    expect(host.installedPackages).toEqual([retained, demoPackage])
    expect(JSON.parse(localStorage.getItem(INSTALLED_PACKAGES_STORAGE_KEY)!)).toEqual([retained, demoPackage])
    expect(host.frameDocumentHTML).toContain(content)
    expect(loadedFrame.classList.contains("loading")).toBe(true)
    expect(editor.shadowRoot!.querySelector(".document-loading")).not.toBeNull()

    completePendingPackageLoad(editor)
    await opening
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".document-loading")).toBeNull()
    expect(loadedFrame.classList.contains("loading")).toBe(false)
    expect(loadedFrame.inert).toBe(false)
    expect(host.fileDirty).toBe(false)
  })

  it("opens the file without unsupported widgets when Open anyway is confirmed", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const body = iframe.contentDocument!.body.innerHTML
    const source = `<script type="module" src="${demoPackage.scripts[0]}"></script><webwriter-demo>
      <script type="application/json" slot="data">{"discard":true}</script><p>Keep this content</p>
    </webwriter-demo>`
    const file = new File([source], "lesson.html")
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([{name: file.name, getFile: async() => file}]))
    vi.spyOn(host, "rememberOpenedDocument").mockResolvedValue({id: "lesson", kind: "local"})
    vi.spyOn(host.packageRegistry, "getPackage").mockRejectedValue(new Error("Widget package unavailable"))
    vi.spyOn(host, "postToEditor").mockImplementation(() => {})
    const dialog = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!.shadowRoot!
      .querySelector<HTMLDialogElement>("#unsupported-widget-packages-dialog")!

    const opening = host.openDocument()
    await vi.waitFor(() => expect(dialog.open).toBe(true))
    expect(host.frameRevision).toBe(0)
    expect(iframe.contentDocument!.body.innerHTML).toBe(body)
    dialog.querySelector<HTMLButtonElement>("button.primary")!.click()
    await vi.waitFor(() => expect(host.frameRevision).toBe(1))
    await editor.updateComplete
    editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.editor-frame")!.dispatchEvent(new Event("load"))
    await vi.waitFor(() => expect(host.packageLoadPromise).not.toBeNull())
    completePendingPackageLoad(editor)
    await opening
    await editor.updateComplete

    expect(host.fileError).toBe("")
    expect(host.fileName).toBe("lesson")
    expect(host.installedPackages).toEqual([])
    expect(host.frameDocumentHTML).toContain("<p>Keep this content</p>")
    expect(host.frameDocumentHTML).not.toContain("<webwriter-demo")
    expect(host.frameDocumentHTML).not.toContain('"discard"')
    expect(editor.shadowRoot!.querySelector(".document-loading")).toBeNull()
  })

  it("keeps a newly opened document hidden when its widget modules fail to load", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const source = `<script type="module" src="${demoPackage.scripts[0]}"></script><webwriter-demo></webwriter-demo>`
    const file = new File([source], "lesson.html")
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([{name: file.name, getFile: async() => file}]))
    vi.spyOn(host.packageRegistry, "getPackage").mockResolvedValue(demoPackage)
    vi.spyOn(host, "postToEditor").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})

    const opening = host.openDocument()
    await vi.waitFor(() => expect(host.frameRevision).toBe(1))
    const loadedFrame = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.editor-frame")!
    loadedFrame.dispatchEvent(new Event("load"))
    await vi.waitFor(() => expect(host.packageLoadPromise).not.toBeNull())
    const requestId = [...host.pendingExecutions.keys()].find((id: string) => id.startsWith("packages-"))
    window.dispatchEvent(new MessageEvent("message", {source: host.editorWindow, origin: window.location.origin,
      data: {type: executeFailureEvent, detail: {requestId, error: {name: "NetworkError", message: "Widget module failed"}}}}))
    await opening
    await editor.updateComplete

    expect(host.fileError).toBe("Widget module failed")
    expect(editor.shadowRoot!.querySelector(".document-loading")).toBeNull()
    expect(loadedFrame.classList.contains("loading")).toBe(true)
    expect(loadedFrame.inert).toBe(true)
    expect(getComputedStyle(loadedFrame).visibility).toBe("hidden")
  })

  it("keeps edits made during widget installation instead of replacing them with the opened file", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const source = `<script type="module" src="${demoPackage.scripts[0]}"></script><webwriter-demo></webwriter-demo>`
    const file = new File([source], "lesson.html")
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([{name: file.name, getFile: async() => file}]))
    let resolved!: (pkg: WebWriterPackage) => void
    const getPackage = vi.spyOn(host.packageRegistry, "getPackage").mockReturnValue(new Promise(resolve => { resolved = resolve }))
    vi.spyOn(console, "error").mockImplementation(() => {})

    const opening = host.openDocument()
    await vi.waitFor(() => expect(getPackage).toHaveBeenCalled())
    iframe.contentDocument!.body.innerHTML = "<p>A concurrent edit</p>"
    host.documentChangeSequence++
    resolved(demoPackage)
    await opening
    await editor.updateComplete
    expect(host.frameRevision).toBe(0)
    expect(host.installedPackages).toEqual([])
    expect(iframe.contentDocument!.body.innerHTML).toBe("<p>A concurrent edit</p>")
    expect(host.fileError).toContain("The document changed while loading its widgets")
  })

  it("keeps the spinner visible while a new empty document's preset is applied", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    let applied!: () => void
    vi.spyOn(host, "reloadDocument").mockResolvedValue(undefined)
    vi.spyOn(host, "applyDefaultLayout").mockReturnValue(new Promise<void>(resolve => { applied = resolve }))
    const creating = host.newDocument("canvas")
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".document-loading")).not.toBeNull()
    applied()
    await creating
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".document-loading")).toBeNull()
  })

  it.each(["success", "failure"])("clears the spinner after a cloud load: %s", async outcome => {
    const {editor} = await mountEditor()
    const host = editor as any
    let fetched!: (value: unknown) => void
    let failed!: (error: Error) => void
    host.backendClient = {getDocument: vi.fn().mockReturnValue(new Promise((resolve, reject) => { fetched = resolve; failed = reject }))}
    let ready!: () => void
    vi.spyOn(host, "reloadDocument").mockReturnValue(new Promise<void>(resolve => { ready = resolve }))

    const opening = host.openBackendDocument("lesson")
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".document-loading")).not.toBeNull()
    if(outcome === "failure") failed(new Error("Could not load lesson"))
    else {
      fetched({id: "lesson", title: "Lesson", format: "html", content: "<p>Lesson</p>"})
      await Promise.resolve()
      await editor.updateComplete
      expect(editor.shadowRoot!.querySelector(".document-loading")).not.toBeNull()
      ready()
    }
    await opening
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".document-loading")).toBeNull()
    if(outcome === "failure") expect(host.documentsError).toBe("Could not load lesson")
  })

  it("does not show a spinner for a cancelled file picker", async () => {
    const {editor} = await mountEditor()
    vi.stubGlobal("showOpenFilePicker", undefined)
    const opening = (editor as any).openDocument()
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".document-loading")).toBeNull()
    editor.shadowRoot!.querySelector('input[type="file"]')!.dispatchEvent(new Event("cancel"))
    await opening
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".document-loading")).toBeNull()
  })
})

describe("DomEditor fullscreen controls", () => {
  async function mountFullscreenEditor() {
    const {editor, iframe} = await mountEditor(editor => {
      Object.assign(editor, {documentLayoutsDismissed: true, documentLayoutsManuallyDismissed: true})
    })
    const root = editor.shadowRoot!
    const ribbon = root.querySelector<AppRibbon>("app-ribbon")!
    const header = root.querySelector<HTMLElement>(".ribbon-header")!
    const toolbox = root.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    const scope = root.querySelector<HTMLDialogElement>(".fullscreen-scope")!
    let modal = false
    const scopeMatches = scope.matches.bind(scope)
    vi.spyOn(scope, "matches").mockImplementation(selector => selector === ":modal" ? modal : scopeMatches(selector))
    vi.spyOn(scope, "showModal").mockImplementation(() => { modal = true; scope.open = true })
    vi.spyOn(scope, "show").mockImplementation(() => { modal = false; scope.open = true })
    vi.spyOn(scope, "close").mockImplementation(() => { modal = false; scope.open = false })
    const open = new Set<HTMLElement>()
    // Happy DOM does not implement browser top-layer promotion. Keep its state
    // local to these controls while exercising the real host event listeners.
    for(const element of [header, toolbox, ...root.querySelectorAll<HTMLElement>(".bottom-detail-panel, .document-layouts-panel")]) {
      const matches = element.matches.bind(element)
      vi.spyOn(element, "matches").mockImplementation(selector => selector === ":popover-open" ? open.has(element) : matches(selector))
      Object.defineProperties(element, {
        showPopover: {configurable: true, value: vi.fn(() => {open.add(element)})},
        hidePopover: {configurable: true, value: vi.fn(() => {open.delete(element)})},
      })
    }
    let fullscreenElement: Element | null = null
    Object.defineProperty(root, "fullscreenElement", {configurable: true, get: () => fullscreenElement})
    const settle = async () => {
      await ribbon.updateComplete
      await toolbox.updateComplete
      await editor.updateComplete
      await ribbon.updateComplete
      await editor.updateComplete
    }
    const fullscreen = async (element: Element | null) => {
      fullscreenElement = element
      editor.ownerDocument.dispatchEvent(new Event("fullscreenchange", {bubbles: true, composed: true}))
      await settle()
    }
    return {editor, iframe, root, ribbon, header, toolbox, scope, open, fullscreen, settle}
  }

  it("immediately shows the same collapsed app bar without a launcher or default toolbox tabs", async () => {
    const {editor, iframe, root, ribbon, header, toolbox, open, fullscreen} = await mountFullscreenEditor()
    await fullscreen(iframe)
    expect(open).toEqual(new Set([header]))
    expect(header.getAttribute("popover")).toBe("manual")
    expect(ribbon.fullscreenControls).toBe(true)
    expect(ribbon.hasAttribute("fullscreen-controls")).toBe(true)
    expect(ribbon.expanded).toBe(false)
    expect(root.querySelector(".fullscreen-launcher")).toBeNull()
    expect(root.querySelector("app-ribbon")).toBe(ribbon)
    expect(root.querySelector("dom-editor-toolbox")).toBe(toolbox)
    expect(iframe.contentDocument!.querySelector("app-ribbon, dom-editor-toolbox")).toBeNull()
    expect((editor as any).fullscreenEditing).toBe(true)
  })

  it("releases the host scrollbar gutter during fullscreen and restores its styles on exit and removal", async () => {
    const {editor, iframe, fullscreen, settle} = await mountFullscreenEditor()
    const document = editor.ownerDocument
    const original = [...document.adoptedStyleSheets]
    const rootStyle = document.documentElement.getAttribute("style")
    await fullscreen(iframe)
    const added = document.adoptedStyleSheets.filter(sheet => !original.includes(sheet))
    expect(added).toHaveLength(1)
    expect(added[0].cssRules[0].cssText).toContain("scrollbar-gutter: auto !important")
    await settle()
    expect(document.adoptedStyleSheets).toEqual([...original, added[0]])
    expect(document.documentElement.getAttribute("style")).toBe(rootStyle)
    await fullscreen(null)
    expect(document.adoptedStyleSheets).toEqual(original)
    await fullscreen(iframe)
    editor.remove()
    expect(document.adoptedStyleSheets).toEqual(original)
  })

  it("replaces Preview with the existing toolbox tabs and opens, switches, and closes the same toolbox", async () => {
    const {editor, iframe, root, ribbon, header, toolbox, open, fullscreen, settle} = await mountFullscreenEditor()
    const tools = Array.from(toolbox.shadowRoot!.querySelectorAll<HTMLButtonElement>(".toolbox-tab-button"), button => button.dataset.tool)
    const frameWindow = iframe.contentWindow
    await fullscreen(iframe)
    const tabs = () => ribbon.shadowRoot!.querySelectorAll<HTMLButtonElement>(".ribbon-top-actions .toolbox-tab-button")
    const button = (tool: string) => ribbon.shadowRoot!.querySelector<HTMLButtonElement>(`.ribbon-top-actions [data-tool="${tool}"]`)!
    expect(Array.from(tabs(), tab => tab.dataset.tool)).toEqual(tools)
    expect(ribbon.shadowRoot!.querySelector(".preview-button")).toBeNull()
    expect(toolbox.shadowRoot!.querySelector(".toolbox-tabs")).toBeNull()
    expect(ribbon.shadowRoot!.querySelector('.toolbox-tabs[role="toolbar"]')).not.toBeNull()
    button("Edit").click()
    await settle()
    expect(root.querySelector("dom-editor-toolbox")).toBe(toolbox)
    expect(toolbox.activeTool).toBe("Edit")
    expect(toolbox.collapsed).toBe(false)
    expect(toolbox.shadowRoot!.querySelector<HTMLElement>(".toolbox-pane")!.hidden).toBe(false)
    expect(button("Edit").getAttribute("aria-pressed")).toBe("true")
    expect(open).toEqual(new Set([toolbox, header]))
    button("Review").click()
    await settle()
    expect(toolbox.activeTool).toBe("Review")
    expect(button("Edit").getAttribute("aria-pressed")).toBe("false")
    expect(button("Review").getAttribute("aria-pressed")).toBe("true")
    button("Review").click()
    await settle()
    expect(toolbox.activeTool).toBeNull()
    expect(toolbox.collapsed).toBe(true)
    expect(open).toEqual(new Set([header]))
    await fullscreen(null)
    expect(toolbox.tabsInRibbon).toBe(false)
    expect(toolbox.shadowRoot!.querySelectorAll(".toolbox-tab-button")).toHaveLength(tools.length)
    expect(ribbon.shadowRoot!.querySelector(".preview-button")).not.toBeNull()
    expect(ribbon.shadowRoot!.querySelector(".toolbox-tabs")).toBeNull()
    expect(iframe.contentWindow).toBe(frameWindow)
    expect((editor as any).fullscreenToolboxOpen).toBe(false)
  })

  it("keeps an already selected toolbox closed on entry until its fullscreen tab is activated", async () => {
    const {iframe, ribbon, toolbox, header, open, fullscreen, settle} = await mountFullscreenEditor()
    toolbox.selectTool("Edit", true)
    await settle()
    await fullscreen(iframe)
    const button = ribbon.shadowRoot!.querySelector<HTMLButtonElement>('.ribbon-top-actions [data-tool="Edit"]')!
    expect(toolbox.activeTool).toBe("Edit")
    expect(toolbox.collapsed).toBe(true)
    expect(button.getAttribute("aria-pressed")).toBe("false")
    expect(open).toEqual(new Set([header]))
    button.click()
    await settle()
    expect(toolbox.collapsed).toBe(false)
    expect(button.getAttribute("aria-pressed")).toBe("true")
    expect(open).toEqual(new Set([toolbox, header]))
  })

  it("shares toolbox tab availability and pending-edit restrictions with the fullscreen bar", async () => {
    const {editor, iframe, ribbon, toolbox, fullscreen, settle} = await mountFullscreenEditor()
    await fullscreen(iframe)
    const host = editor as any
    host.settings = {...host.settings, disableAI: true}
    await settle()
    expect(ribbon.shadowRoot!.querySelector('.ribbon-top-actions [data-tool="AI"]')).toBeNull()
    expect(ribbon.shadowRoot!.querySelector('.ribbon-top-actions [data-tool="Feedback"]')).toBeNull()
    host.htmlPending = true
    await settle()
    const buttons = Array.from(ribbon.shadowRoot!.querySelectorAll<HTMLButtonElement>(".ribbon-top-actions .toolbox-tab-button"))
    expect(buttons.length).toBeGreaterThan(0)
    for(const button of buttons) expect(button.disabled).toBe(button.dataset.tool !== "Edit")
    expect(toolbox.htmlPending).toBe(true)
  })

  it("keeps fullscreen toolboxes above a visible bottom pane and clears positioning on exit", async () => {
    const {editor, iframe, root, ribbon, toolbox, fullscreen, settle} = await mountFullscreenEditor()
    const panel = root.querySelector<HTMLElement>(".bottom-detail-panel")!
    vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 420, 800, 180))
    Object.assign(editor, {localPackages: [demoPackage]})
    await fullscreen(iframe)
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>('.ribbon-top-actions [data-tool="Review"]')!.click()
    await settle()
    toolbox.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Checks & Tests"]')!.click()
    await settle()
    expect(toolbox.activeTool).toBe("Review")
    expect(toolbox.matches(":popover-open")).toBe(true)
    expect(panel.matches(":popover-open")).toBe(true)
    expect(toolbox.style.getPropertyValue("--fullscreen-bottom-pane-height")).toBe("180px")
    await fullscreen(null)
    expect(toolbox.style.getPropertyValue("--fullscreen-bottom-pane-height")).toBe("")
    expect(toolbox.hasAttribute("popover")).toBe(false)
  })

  it("opens existing editing commands from the app icon while keeping the app bar collapsed", async () => {
    const {iframe, ribbon, header, open, fullscreen, settle} = await mountFullscreenEditor()
    await fullscreen(iframe)
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".brand")!.click()
    await settle()
    const menu = ribbon.shadowRoot!.querySelector<RibbonMenu>("#ribbon-file-menu")!
    await menu.updateComplete
    expect(ribbon.menuOpen).toBe(true)
    expect(menu.hidden).toBe(false)
    expect(menu.groups.flatMap(group => group.buttons.map(button => typeof button === "string" ? button : button.label)))
      .toEqual(expect.arrayContaining(["Format", "Insert"]))
    expect(ribbon.expanded).toBe(false)
    expect(open).toEqual(new Set([header]))
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".brand")!.click()
    await settle()
    expect(ribbon.menuOpen).toBe(false)
    expect(open).toEqual(new Set([header]))
  })

  it.each([true, false])("restores initial expanded=%s and breadcrumb state on fullscreen exit", async expanded => {
    vi.stubGlobal("innerHeight", 800)
    const {editor, iframe, ribbon, header, toolbox, open, fullscreen, settle} = await mountFullscreenEditor()
    ribbon.expanded = expanded
    await settle()
    const breadcrumbVisible = (editor as any).breadcrumbVisible
    await fullscreen(iframe)
    expect(ribbon.expanded).toBe(false)
    expect(open).toEqual(new Set([header]))
    await fullscreen(null)
    expect(ribbon.expanded).toBe(expanded)
    expect(ribbon.fullscreenControls).toBe(false)
    expect((editor as any).breadcrumbVisible).toBe(breadcrumbVisible)
    expect(toolbox.hidden).toBe(!breadcrumbVisible)
    expect(open.size).toBe(0)
    for(const element of [header, toolbox]) {
      expect(element.hasAttribute("popover")).toBe(false)
      expect(element.style.getPropertyValue("--fullscreen-ribbon-height")).toBe("")
    }
  })

  it.each([600, 900])("keeps the fullscreen app bar collapsed at viewport height %s", async height => {
    vi.stubGlobal("innerHeight", 800)
    const {iframe, ribbon, header, open, fullscreen, settle} = await mountFullscreenEditor()
    await fullscreen(iframe)
    vi.stubGlobal("innerHeight", height)
    window.dispatchEvent(new Event("resize"))
    await settle()
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".brand")!.click()
    await settle()
    expect(ribbon.menuOpen).toBe(true)
    expect(ribbon.expanded).toBe(false)
    expect(open).toEqual(new Set([header]))
    window.dispatchEvent(new Event("resize"))
    await settle()
    expect(ribbon.expanded).toBe(false)
    vi.stubGlobal("innerHeight", 800)
    window.dispatchEvent(new Event("resize"))
    await fullscreen(null)
    expect(ribbon.expanded).toBe(true)
  })

  it("preserves the app bar across nested widget fullscreen changes and repeated cleanup", async () => {
    const {editor, iframe, ribbon, header, toolbox, scope, open, fullscreen, settle} = await mountFullscreenEditor()
    await fullscreen(iframe)
    // Widget and shadow-descendant changes keep the same host iframe.
    await fullscreen(iframe)
    expect(ribbon.expanded).toBe(false)
    expect(open).toEqual(new Set([header]))
    expect(scope.showModal).toHaveBeenCalledOnce()
    await fullscreen(null)
    await fullscreen(null)
    editor.remove()
    await settle()
    expect(scope.showModal).toHaveBeenCalledOnce()
    expect(scope.close).toHaveBeenCalledTimes(2)
    expect(open.size).toBe(0)
    expect((editor as any).fullscreenRibbonState).toBeNull()
    for(const element of [header, toolbox]) {
      expect(element.hasAttribute("popover")).toBe(false)
      expect(element.style.getPropertyValue("--fullscreen-ribbon-height")).toBe("")
    }
  })

  it("uses a stable modal scope without moving or reloading the editor frame", async () => {
    const {iframe, root, ribbon, header, toolbox, scope, fullscreen} = await mountFullscreenEditor()
    const editorWindow = iframe.contentWindow
    const editorDocument = iframe.contentDocument!
    const paragraph = editorDocument.querySelector("p")!
    paragraph.textContent = "Keep the live document"
    expect(scope.open).toBe(true)
    expect(scope.matches(":modal")).toBe(false)
    expect(scope.getAttribute("role")).toBe("presentation")
    expect(scope.contains(iframe)).toBe(true)
    await fullscreen(iframe)
    expect(scope.matches(":modal")).toBe(true)
    expect(scope.getAttribute("role")).toBe("dialog")
    expect(scope.showModal).toHaveBeenCalledOnce()
    expect([ribbon, header, toolbox].every(element => scope.contains(element))).toBe(true)
    await fullscreen(null)
    expect(scope.open).toBe(true)
    expect(scope.matches(":modal")).toBe(false)
    expect(scope.getAttribute("role")).toBe("presentation")
    expect(scope.show).toHaveBeenCalledOnce()
    expect(root.querySelector("iframe.editor-frame")).toBe(iframe)
    expect(iframe.contentWindow).toBe(editorWindow)
    expect(iframe.contentDocument).toBe(editorDocument)
    expect(editorDocument.querySelector("p")).toBe(paragraph)
    expect(paragraph.textContent).toBe("Keep the live document")
  })

  it("routes modal cancellation through fullscreen exit while preserving its stable scope", async () => {
    const {editor, iframe, scope, fullscreen} = await mountFullscreenEditor()
    const exitFullscreen = vi.fn(async () => {})
    const previous = Object.getOwnPropertyDescriptor(editor.ownerDocument, "exitFullscreen")
    Object.defineProperty(editor.ownerDocument, "exitFullscreen", {configurable: true, value: exitFullscreen})
    try {
      await fullscreen(iframe)
      const cancel = new Event("cancel", {cancelable: true})
      expect(scope.dispatchEvent(cancel)).toBe(false)
      expect(cancel.defaultPrevented).toBe(true)
      expect(exitFullscreen).toHaveBeenCalledOnce()
      expect(scope.matches(":modal")).toBe(true)
      await fullscreen(null)
      expect(scope.open).toBe(true)
      expect(scope.matches(":modal")).toBe(false)
    }
    finally {
      if(previous) Object.defineProperty(editor.ownerDocument, "exitFullscreen", previous)
      else Reflect.deleteProperty(editor.ownerDocument, "exitFullscreen")
    }
  })

  it("keeps active toolboxes closed and retains the existing app menu command path", async () => {
    const {editor, iframe, ribbon, toolbox, header, open, fullscreen, settle} = await mountFullscreenEditor()
    toolbox.activeTool = "Edit"
    await toolbox.updateComplete
    await fullscreen(iframe)
    expect(open).toEqual(new Set([header]))
    expect(toolbox.matches(":popover-open")).toBe(false)
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".brand")!.click()
    await settle()
    const menu = ribbon.shadowRoot!.querySelector<RibbonMenu>("#ribbon-file-menu")!
    await menu.updateComplete
    menu.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label: "mark:b", apply: true}, bubbles: true, composed: true,
    }))
    await settle()
    expect(execute).toHaveBeenCalledWith({type: "addMark", mark: "b"})
    expect(open).toEqual(new Set([header]))
  })

  it("promotes Checks & Tests already open before fullscreen and restores its ordinary presentation", async () => {
    const {editor, iframe, root, header, open, fullscreen, settle} = await mountFullscreenEditor()
    const panel = root.querySelector<HTMLElement>(".bottom-detail-panel")!
    Object.assign(editor, {checksOpen: true, localPackages: [demoPackage]})
    await settle()
    expect(panel.hasAttribute("inert")).toBe(false)
    expect(panel.hasAttribute("popover")).toBe(false)
    const consoleElement = panel.querySelector("bottom-detail-panel")
    await fullscreen(iframe)
    expect(open).toEqual(new Set([panel, header]))
    expect(panel.querySelector("bottom-detail-panel")).toBe(consoleElement)
    await fullscreen(null)
    expect(root.querySelector(".bottom-detail-panel")).toBe(panel)
    expect(panel.hasAttribute("popover")).toBe(false)
    expect(panel.hasAttribute("inert")).toBe(false)
    expect(open.size).toBe(0)
  })

  it("uses the existing bottom panel for review and hides it when review closes", async () => {
    const {editor, iframe, root, header, open, fullscreen, settle} = await mountFullscreenEditor()
    const panel = root.querySelector<HTMLElement>(".bottom-detail-panel")!
    await fullscreen(iframe)
    Object.assign(editor, {reviewOpen: true})
    await settle()
    expect(root.querySelector(".bottom-detail-panel")).toBe(panel)
    expect(panel.hasAttribute("inert")).toBe(false)
    expect(open).toEqual(new Set([panel, header]))
    const consoleElement = panel.querySelector("bottom-detail-panel")!
    await (consoleElement as any).updateComplete
    expect(consoleElement.mode).toBe("versions")
    Object.assign(editor, {reviewOpen: false})
    await settle()
    expect(panel.hasAttribute("inert")).toBe(true)
    expect(open).toEqual(new Set([header]))
    await fullscreen(null)
    expect(panel.hasAttribute("popover")).toBe(false)
  })

  it("promotes visible layout choices and restores their existing node on exit", async () => {
    const {editor, iframe, root, header, open, fullscreen, settle} = await mountFullscreenEditor()
    const panel = root.querySelector<HTMLElement>(".document-layouts-panel")!
    await fullscreen(iframe)
    Object.assign(editor, {documentLayoutsDismissed: false})
    await settle()
    expect(panel.hasAttribute("inert")).toBe(false)
    expect(open).toEqual(new Set([panel, header]))
    Object.assign(editor, {documentLayoutsDismissed: true})
    await settle()
    expect(open).toEqual(new Set([header]))
    await fullscreen(null)
    expect(root.querySelector(".document-layouts-panel")).toBe(panel)
    expect(panel.hasAttribute("popover")).toBe(false)
    expect(panel.hasAttribute("inert")).toBe(true)
  })

  it("disables Preview buttons, commands, and its configured shortcut during fullscreen", async () => {
    const {editor, iframe, root, ribbon, fullscreen, settle} = await mountFullscreenEditor()
    const host = editor as any
    const preview = ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!
    expect(preview.disabled).toBe(false)
    await fullscreen(iframe)
    expect(ribbon.shadowRoot!.querySelector(".preview-button")).toBeNull()
    const snapshot = vi.spyOn(host, "currentPreviewHTMLFromFrame")
    host.handleRibbonButtonClick(new CustomEvent("ribbon-button-click", {detail: {label: "Preview"}}))
    const shortcut = host.settings.shortcuts["editor.preview"] as string
    const keydown = new KeyboardEvent("keydown", {
      key: "p", code: "KeyP", ctrlKey: shortcut.includes("Ctrl"), metaKey: shortcut.includes("Meta"),
      altKey: shortcut.includes("Alt"), shiftKey: shortcut.includes("Shift"), bubbles: true, cancelable: true,
    })
    iframe.contentDocument!.dispatchEvent(keydown)
    expect(keydown.defaultPrevented).toBe(true)
    await host.enterPreview()
    await settle()
    expect(host.previewActive).toBe(false)
    expect(snapshot).not.toHaveBeenCalled()
    expect(root.querySelector("iframe.preview-frame")).toBeNull()
    expect(root.querySelector("iframe.editor-frame")).toBe(iframe)
    expect(iframe.hidden).toBe(false)
    await fullscreen(null)
    expect(ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!.disabled).toBe(false)
  })

  it("abandons a pending preview snapshot when the editing iframe enters fullscreen", async () => {
    const {editor, iframe, root, fullscreen, settle} = await mountFullscreenEditor()
    const host = editor as any
    host.editorOpaque = true
    vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    vi.spyOn(host, "requestFrameControl").mockResolvedValue(undefined)
    const setEditingLocked = vi.spyOn(host, "setPreviewEditingLocked").mockResolvedValue(undefined)
    let resolveSnapshot!: (html: string) => void
    const snapshot = vi.spyOn(host, "currentPreviewHTMLFromFrame").mockImplementation(() => new Promise<string>(resolve => { resolveSnapshot = resolve }))
    const opening = host.enterPreview() as Promise<void>
    await vi.waitFor(() => expect(snapshot).toHaveBeenCalledOnce())
    await fullscreen(iframe)
    resolveSnapshot("<!doctype html><html><head></head><body><p>Preview snapshot</p></body></html>")
    await opening
    await settle()
    expect(host.previewActive).toBe(false)
    expect(host.previewTransition).toBe(false)
    expect(setEditingLocked).toHaveBeenCalledWith(false)
    expect(root.querySelector("iframe.preview-frame")).toBeNull()
    expect(root.querySelector("iframe.editor-frame")).toBe(iframe)
    expect(iframe.hidden).toBe(false)
  })

  it("ignores fullscreen belonging to another element", async () => {
    const {editor, header, toolbox, open, fullscreen} = await mountFullscreenEditor()
    await fullscreen(document.createElement("video"))
    expect((editor as any).fullscreenEditing).toBe(false)
    expect(open.size).toBe(0)
    for(const element of [header, toolbox]) expect(element.hasAttribute("popover")).toBe(false)
  })

  it("cleans up promoted controls and the modal scope when disconnected", async () => {
    const {editor, iframe, header, toolbox, scope, open, fullscreen, settle} = await mountFullscreenEditor()
    await fullscreen(iframe)
    editor.remove()
    await settle()
    expect(scope.close).toHaveBeenCalledTimes(2)
    expect(scope.matches(":modal")).toBe(false)
    expect(open.size).toBe(0)
    for(const element of [header, toolbox]) expect(element.hasAttribute("popover")).toBe(false)
    editor.ownerDocument.dispatchEvent(new Event("fullscreenchange"))
    await settle()
    expect((editor as any).fullscreenEditing).toBe(false)
    expect(scope.showModal).toHaveBeenCalledOnce()
  })
})

describe("fullscreen package reload", () => {
  async function withReload(run: (context: {
    editor: DomEditor, iframe: HTMLIFrameElement, host: any,
    exit: ReturnType<typeof vi.fn<() => Promise<void>>>, setFullscreen: (element: Element | null) => void,
    snapshot: ReturnType<typeof vi.spyOn>, reset: ReturnType<typeof vi.spyOn>, cancel: ReturnType<typeof vi.spyOn>,
  }) => Promise<void>) {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const root = editor.shadowRoot!
    const previousFullscreen = Object.getOwnPropertyDescriptor(root, "fullscreenElement")
    const previousExit = Object.getOwnPropertyDescriptor(editor.ownerDocument, "exitFullscreen")
    let fullscreenElement: Element | null = iframe
    Object.defineProperty(root, "fullscreenElement", {configurable: true, get: () => fullscreenElement})
    const setFullscreen = (element: Element | null) => { fullscreenElement = element }
    const exit = vi.fn(async () => {fullscreenElement = null})
    Object.defineProperty(editor.ownerDocument, "exitFullscreen", {configurable: true, value: exit})
    const snapshot = vi.spyOn(editor, "execute").mockResolvedValue({update: []})
    const reset = vi.spyOn(host, "resetEditorFrame")
    const cancel = vi.spyOn(root.querySelector<AppRibbon>("app-ribbon")!, "cancelAIWork").mockResolvedValue(undefined)
    vi.spyOn(host, "waitForEditorWindow").mockResolvedValue(window)
    try { await run({editor, iframe: iframe as HTMLIFrameElement, host, exit, setFullscreen, snapshot, reset, cancel}) }
    finally {
      if(previousFullscreen) Object.defineProperty(root, "fullscreenElement", previousFullscreen)
      else Reflect.deleteProperty(root, "fullscreenElement")
      if(previousExit) Object.defineProperty(editor.ownerDocument, "exitFullscreen", previousExit)
      else Reflect.deleteProperty(editor.ownerDocument, "exitFullscreen")
    }
  }

  it("keeps the old frame mounted and delays snapshots and reset until fullscreen exit resolves", async () => {
    await withReload(async ({editor, iframe, host, exit, setFullscreen, snapshot, reset, cancel}) => {
      let finishExit!: () => void
      exit.mockImplementation(() => new Promise<void>(resolve => {finishExit = () => {setFullscreen(null); resolve()}}))
      const oldWindow = iframe.contentWindow
      const revision = host.frameRevision
      const previousPackages = host.installedPackages
      const nextPackages = [{...demoPackage, scripts: [], styles: []}]
      const loading = host.reloadEditor(nextPackages) as Promise<void>
      expect(exit).toHaveBeenCalledOnce()
      expect(iframe.isConnected).toBe(true)
      expect(iframe.contentWindow).toBe(oldWindow)
      expect(host.frameRevision).toBe(revision)
      expect(host.installedPackages).toBe(previousPackages)
      expect(snapshot).not.toHaveBeenCalled()
      expect(reset).not.toHaveBeenCalled()
      expect(cancel).not.toHaveBeenCalled()
      finishExit()
      await loading
      await editor.updateComplete
      expect(snapshot).toHaveBeenCalledWith({type: "snapshotState"})
      expect(reset).toHaveBeenCalledOnce()
      expect(host.frameRevision).toBe(revision + 1)
      expect(host.installedPackages).toBe(nextPackages)
      expect(editor.shadowRoot!.querySelector("iframe.editor-frame")).not.toBe(iframe)
      expect(iframe.isConnected).toBe(false)
    })
  })

  it("aborts the reload without changing packages or detaching the frame if fullscreen exit fails", async () => {
    await withReload(async ({editor, iframe, host, exit, snapshot, reset, cancel}) => {
      const previousPackages = host.installedPackages
      const revision = host.frameRevision
      exit.mockRejectedValue(new Error("Fullscreen exit failed"))
      await expect(host.reloadEditor([{...demoPackage, scripts: [], styles: []}])).rejects.toThrow("Fullscreen exit failed")
      expect(snapshot).not.toHaveBeenCalled()
      expect(reset).not.toHaveBeenCalled()
      expect(cancel).not.toHaveBeenCalled()
      expect(host.installedPackages).toBe(previousPackages)
      expect(host.frameRevision).toBe(revision)
      expect(editor.shadowRoot!.querySelector("iframe.editor-frame")).toBe(iframe)
      expect(iframe.isConnected).toBe(true)
    })
  })

  it("does not exit fullscreen belonging to an unrelated element", async () => {
    await withReload(async ({host, exit, setFullscreen, snapshot, reset}) => {
      setFullscreen(document.createElement("video"))
      const revision = host.frameRevision
      await host.reloadEditor([])
      expect(exit).not.toHaveBeenCalled()
      expect(snapshot).toHaveBeenCalledWith({type: "snapshotState"})
      expect(reset).toHaveBeenCalledOnce()
      expect(host.frameRevision).toBe(revision + 1)
    })
  })

  it("rejects a stale reload if the editor frame changes while fullscreen exit is pending", async () => {
    await withReload(async ({editor, host, exit, setFullscreen, reset}) => {
      let finishExit!: () => void
      exit.mockImplementation(() => new Promise<void>(resolve => {finishExit = () => {setFullscreen(null); resolve()}}))
      const previousPackages = host.installedPackages
      const revision = host.frameRevision
      const loading = host.reloadEditor([{...demoPackage, scripts: [], styles: []}]) as Promise<void>
      const rejected = expect(loading).rejects.toThrow("The editor changed while loading packages")
      host.frameRevision++
      await editor.updateComplete
      const replacement = editor.shadowRoot!.querySelector("iframe.editor-frame")
      finishExit()
      await rejected
      expect(reset).not.toHaveBeenCalled()
      expect(host.frameRevision).toBe(revision + 1)
      expect(host.installedPackages).toBe(previousPackages)
      expect(editor.shadowRoot!.querySelector("iframe.editor-frame")).toBe(replacement)
    })
  })
})


describe("DomEditor ribbon drag relay", () => {
  function dragEvent(type: string, data: DataTransfer, extra: Record<string, unknown> = {}) {
    const event = new Event(type, {bubbles: true, cancelable: true, composed: true})
    Object.assign(event, {dataTransfer: data, clientX: 0, clientY: 0, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...extra})
    return event
  }

  async function startDrag(editor: DomEditor, types: Record<string, string>) {
    const data = new DataTransfer()
    Object.entries(types).forEach(([type, value]) => data.setData(type, value))
    const source = document.createElement("button")
    editor.shadowRoot!.append(source)
    source.dispatchEvent(dragEvent("dragstart", data))
    await editor.updateComplete
    return data
  }

  it("activates only a quick drop on the original ribbon drag source", async () => {
    const {editor} = await mountEditor()
    const source = document.createElement("button")
    source.draggable = true
    const child = document.createElement("span")
    source.append(child)
    const other = document.createElement("button")
    editor.shadowRoot!.append(source, other)
    const clicked = vi.fn()
    source.addEventListener("click", clicked)
    const data = new DataTransfer()
    data.setData(ribbonInsertionDragType, "element:p")
    const now = vi.spyOn(performance, "now").mockReturnValue(1000)
    const start = () => source.dispatchEvent(dragEvent("dragstart", data))

    start()
    const over = dragEvent("dragover", data)
    child.dispatchEvent(over)
    expect(over.defaultPrevented).toBe(true)
    const otherDrop = dragEvent("drop", data)
    other.dispatchEvent(otherDrop)
    expect(otherDrop.defaultPrevented).toBe(false)
    expect(clicked).not.toHaveBeenCalled()
    now.mockReturnValue(1249)
    const drop = dragEvent("drop", data)
    child.dispatchEvent(drop)
    expect(drop.defaultPrevented).toBe(true)
    expect(clicked).toHaveBeenCalledTimes(1)
    source.dispatchEvent(dragEvent("dragend", data))
    child.dispatchEvent(dragEvent("drop", data))
    expect(clicked).toHaveBeenCalledTimes(1)

    now.mockReturnValue(2000)
    start()
    now.mockReturnValue(2250)
    const lateDrop = dragEvent("drop", data)
    source.dispatchEvent(lateDrop)
    expect(lateDrop.defaultPrevented).toBe(false)
    expect(clicked).toHaveBeenCalledTimes(1)
    source.dispatchEvent(dragEvent("dragend", data))
    now.mockRestore()
  })

  it("relays shape keyboard payloads into the graphic frame", async () => {
    const {graphicShapeDragType} = await import("../graphic")
    const {editor, iframe} = await mountEditor()
    vi.spyOn(iframe, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 300, 200))
    const post = vi.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(() => undefined)
    const payload = JSON.stringify({shape: "ellipse", paint: {fill: "red"}})
    const data = await startDrag(editor, {[graphicShapeDragType]: payload})
    const shield = editor.shadowRoot!.querySelector(".ribbon-drag-shield")!
    expect(shield).toBeTruthy()
    shield.dispatchEvent(dragEvent("drop", data, {clientX: 60, clientY: 70}))
    expect(post.mock.calls.map(([message]) => message)).toContainEqual(expect.objectContaining({
      type: editorFrameControlMessage, command: "drag", event: "drop", x: 50, y: 50,
      data: {[graphicShapeDragType]: payload},
    }))
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".ribbon-drag-shield")).toBeNull()
  })

  it("relays ribbon drags over the cross-site editor frame and removes the shield afterwards", async () => {
    const {editor, iframe} = await mountEditor()
    vi.spyOn(iframe, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 300, 200))
    const post = vi.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(() => undefined)
    const relayed = () => post.mock.calls.map(([message]) => message as Record<string, unknown>)
      .filter(message => message.type === editorFrameControlMessage && message.command === "drag")
    const data = await startDrag(editor, {[elementDragType]: "h2", [`${elementDragType}-h2`]: "h2", "text/html": "<h2></h2>"})
    const shield = editor.shadowRoot!.querySelector(".ribbon-drag-shield")!
    expect(shield).toBeTruthy()

    const over = dragEvent("dragover", data, {clientX: 60, clientY: 70, altKey: true})
    shield.dispatchEvent(over)
    expect(over.defaultPrevented).toBe(true)
    expect(data.dropEffect).toBe("copy")
    expect(relayed().at(-1)).toMatchObject({event: "dragover", x: 50, y: 50, altKey: true,
      data: {[elementDragType]: "h2", [`${elementDragType}-h2`]: "h2", "text/html": "<h2></h2>"}})
    // Points over the stage but outside the frame clear the frame's drop caret.
    shield.dispatchEvent(dragEvent("dragover", data, {clientX: 5, clientY: 70}))
    expect(data.dropEffect).toBe("none")
    expect(relayed().at(-1)).toMatchObject({event: "dragleave"})
    shield.dispatchEvent(dragEvent("dragleave", data))
    expect(relayed().at(-1)).toMatchObject({event: "dragleave"})

    const drop = dragEvent("drop", data, {clientX: 110, clientY: 120})
    shield.dispatchEvent(drop)
    expect(drop.defaultPrevented).toBe(true)
    expect(relayed().at(-1)).toMatchObject({event: "drop", x: 100, y: 100})
    const count = relayed().length
    editor.shadowRoot!.dispatchEvent(new Event("dragend", {bubbles: true, composed: true}))
    await editor.updateComplete
    expect(relayed()).toHaveLength(count)
    expect(editor.shadowRoot!.querySelector(".ribbon-drag-shield")).toBeNull()
  })

  it("relays a compact element button through the same frame shield as a widget", async () => {
    const {editor, iframe} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    await ribbon.updateComplete
    const button = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-drawer[label="Elements"] ribbon-button[slot="compact"][label="Text"]')!
    await button.updateComplete
    const source = button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
    const data = new DataTransfer()
    vi.spyOn(data, "setDragImage").mockImplementation(() => {})
    source.dispatchEvent(dragEvent("dragstart", data))
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".ribbon-drag-shield")).not.toBeNull()
    vi.spyOn(iframe, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 300, 200))
    const post = vi.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(() => undefined)
    editor.shadowRoot!.querySelector(".ribbon-drag-shield")!
      .dispatchEvent(dragEvent("drop", data, {clientX: 60, clientY: 70}))
    expect(post).toHaveBeenCalledWith(expect.objectContaining({
      type: editorFrameControlMessage, command: "drag", event: "drop", x: 50, y: 50,
      data: expect.objectContaining({[ribbonInsertionDragType]: "element:p"}),
    }), expect.anything())
  })

  it("clears the frame's drop caret when a ribbon drag is cancelled", async () => {
    const {editor, iframe} = await mountEditor()
    const post = vi.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(() => undefined)
    await startDrag(editor, {[elementDragType]: "h2", [`${elementDragType}-h2`]: "h2"})
    expect(editor.shadowRoot!.querySelector(".ribbon-drag-shield")).toBeTruthy()
    editor.shadowRoot!.dispatchEvent(new Event("dragend", {bubbles: true, composed: true}))
    await editor.updateComplete
    expect(post).toHaveBeenCalledWith(expect.objectContaining({type: editorFrameControlMessage, command: "drag", event: "dragleave"}), expect.anything())
    expect(editor.shadowRoot!.querySelector(".ribbon-drag-shield")).toBeNull()
  })

  it("leaves other drags to the browser", async () => {
    const {editor} = await mountEditor()
    await startDrag(editor, {"text/plain": "text"})
    expect(editor.shadowRoot!.querySelector(".ribbon-drag-shield")).toBeNull()
  })
})

describe("DomEditor breadcrumb visibility", () => {
  it.each(["checks", "versions", "math", "shape", "link"])("collapses the docked toolbox while %s is open and restores it on close", async surface => {
    const {editor} = await mountEditor(editor => {
      if(surface === "checks") vi.spyOn(editor as any, "restoreLocalPackages").mockResolvedValue(undefined)
    })
    const host = editor as any
    vi.spyOn(editor, "execute").mockResolvedValue(emptyVersionHistoryState())
    vi.spyOn(host, "focusEditor").mockImplementation(() => {})
    host.narrowLayout = true
    if(surface === "checks") host.localPackages = [demoPackage]
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.selectTool(surface === "versions" || surface === "checks" ? "Review" : "Edit")
    await editor.updateComplete
    await toolbox.updateComplete
    if(surface === "checks" || surface === "versions") {
      if(surface === "checks") toolbox.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Checks & Tests"]')!.click()
      else toolbox.shadowRoot!.querySelector<HTMLButtonElement>(".versions-console-toggle")!.click()
    }
    else if(surface === "math") host.mathSelection = {active: true, display: "inline"}
    else if(surface === "shape") host.graphicSelection = {active: true, capture: true}
    else host.linkSelection = {active: true, identity: "link-1", href: "https://example.com", text: "Example",
      attributes: {href: "https://example.com"}, targets: [], references: []}
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.collapsed).toBe(true)
    expect(toolbox.shadowRoot!.querySelector<HTMLElement>(".toolbox-pane")!.hidden).toBe(true)
    expect(toolbox.activeTool).toBe(surface === "versions" || surface === "checks" ? "Review" : "Edit")
    if(surface === "checks" || surface === "versions") {
      expect(editor.shadowRoot!.querySelector<HTMLElement>(".bottom-detail-panel")!.inert).toBe(false)
      expect(host[surface === "checks" ? "checksOpen" : "reviewOpen"]).toBe(true)
    }
    else {
      const keyboard = editor.shadowRoot!.querySelector(`dom-editor-${surface}-keyboard`)!
      keyboard.dispatchEvent(new CustomEvent(`${surface}-keyboard-close`))
      await editor.updateComplete
      await toolbox.updateComplete
      expect(toolbox.collapsed).toBe(false)
      editor.shadowRoot!.querySelector<HTMLButtonElement>(".math-keyboard-open")!.click()
      await editor.updateComplete
      await toolbox.updateComplete
      expect(toolbox.collapsed).toBe(true)
    }
    // A tab remains usable even when it is the remembered current tool.
    toolbox.shadowRoot!.querySelector<HTMLButtonElement>(`[data-tool="${toolbox.activeTool}"]`)!.click()
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.collapsed).toBe(false)
    expect(toolbox.shadowRoot!.querySelector<HTMLElement>(".toolbox-pane")!.hidden).toBe(false)
  })

  it("keeps wide toolboxes expanded and preserves pending HTML when the container narrows", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.selectTool("Edit")
    Object.assign(editor, {htmlMode: true, htmlPending: true, htmlSource: "<p>Draft</p>"})
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.collapsed).toBe(false)
    host.narrowLayout = true
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.collapsed).toBe(true)
    expect(host.htmlPending).toBe(true)
    expect(host.htmlSource).toBe("<p>Draft</p>")
    expect(host.htmlMode).toBe(true)
    host.narrowLayout = false
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.collapsed).toBe(false)
    expect(toolbox.activeTool).toBe("Edit")
  })

  it("keeps a version preview while collapsed and clears it when its tab replaces Versions", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const clearPreview = vi.spyOn(host, "clearHistoryPreview").mockResolvedValue(undefined)
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.selectTool("Review")
    const preview = {checkpointId: "old", added: 1, removed: 0, modified: 0, isCurrent: false}
    Object.assign(editor, {reviewOpen: true, historyState: {...emptyVersionHistoryState(), preview}, narrowLayout: true})
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.collapsed).toBe(true)
    expect(host.historyState.preview).toBe(preview)
    expect(clearPreview).not.toHaveBeenCalled()
    toolbox.shadowRoot!.querySelector<HTMLButtonElement>('[data-tool="Review"]')!.click()
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.collapsed).toBe(false)
    expect(host.reviewOpen).toBe(false)
    expect(clearPreview).toHaveBeenCalledOnce()
  })

  it("hides the breadcrumb and toolbox when collapsed and restores them when the ribbon expands", async () => {
    const {editor} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const breadcrumb = editor.shadowRoot!.querySelector<HTMLElement>("dom-editor-breadcrumb")!
    const toolbox = editor.shadowRoot!.querySelector<HTMLElement>("dom-editor-toolbox")!

    expect(breadcrumb.hidden).toBe(false)
    expect(toolbox.hidden).toBe(false)

    ribbon.expanded = false
    await ribbon.updateComplete
    await editor.updateComplete
    await ribbon.updateComplete
    expect(breadcrumb.hidden).toBe(true)
    expect(getComputedStyle(breadcrumb).display).toBe("none")
    expect(toolbox.hidden).toBe(true)
    expect(ribbon.breadcrumbVisible).toBe(false)

    const fileMenu = ribbon.shadowRoot!.querySelector("ribbon-menu")!
    await fileMenu.updateComplete
    expect(fileMenu.shadowRoot!.querySelector('[title="Show breadcrumb"]')).toBeNull()
    expect(fileMenu.shadowRoot!.querySelector('[title="Hide breadcrumb"]')).toBeNull()

    ribbon.expanded = true
    await ribbon.updateComplete
    await editor.updateComplete
    expect(breadcrumb.hidden).toBe(false)
    expect(toolbox.hidden).toBe(false)
    await ribbon.updateComplete
    await fileMenu.updateComplete
    expect(fileMenu.shadowRoot!.querySelector('[title="Hide breadcrumb"]')).toBeNull()
  })

  it.each([true, false])("applies the short viewport collapse only to fine pointers (coarse: %s)", async coarse => {
    vi.stubGlobal("innerHeight", 800)
    const matchMedia = window.matchMedia.bind(window)
    const pointer = new EventTarget()
    vi.spyOn(window, "matchMedia").mockImplementation(query => query === "(pointer: coarse)"
      ? Object.assign(pointer, {matches: coarse, media: query}) as MediaQueryList : matchMedia(query))
    const {editor} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const breadcrumb = editor.shadowRoot!.querySelector<HTMLElement>("dom-editor-breadcrumb")!
    expect(ribbon.expanded).toBe(true)

    vi.stubGlobal("innerHeight", 450)
    window.dispatchEvent(new Event("resize"))
    await ribbon.updateComplete
    await editor.updateComplete
    expect(ribbon.expanded).toBe(coarse)
    expect(breadcrumb.hidden).toBe(!coarse)

    vi.stubGlobal("innerHeight", 800)
    window.dispatchEvent(new Event("resize"))
    await ribbon.updateComplete
    await editor.updateComplete
    expect(ribbon.expanded).toBe(true)
    expect(breadcrumb.hidden).toBe(false)
  })
})

async function widgetSearch(editor: DomEditor, expanded = true) {
  await editor.updateComplete
  const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
  ribbon.expanded = expanded
  if(!expanded) ribbon.menuOpen = true
  await ribbon.updateComplete
  let search = ribbon.shadowRoot!.querySelector("package-search")
  if(!expanded) {
    const menu = ribbon.shadowRoot!.querySelector<RibbonMenu>("#ribbon-file-menu")!
    await menu.updateComplete
    menu.shadowRoot!.querySelector<HTMLButtonElement>('button[title="Packages"]')!.click()
    await menu.updateComplete
    search = menu.shadowRoot!.querySelector("package-search")
  }
  expect(search).not.toBeNull()
  await search!.updateComplete
  return search!
}

describe("Develop local packages", () => {
  it("removes a local package through the Widgets ribbon and stops watching its folder", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const local = {...demoPackage, developerSource: {kind: "local", path: "demo-folder"}}
    const other = {...demoPackage, name: "@local/other", label: "Other"}
    const dispose = vi.fn()
    host.localPackageManager.records.set("local-id", {id: "local-id", directory: {}, package: local, enabled: true, revision: 0, warnings: [], monitor: {dispose}})
    host.localPackageManager.records.set("other-id", {id: "other-id", directory: {}, package: other, enabled: false, revision: 0, warnings: []})
    host.localPackages = [local, other]
    host.selectedLocalPackageName = local.name
    host.installedPackages = [local, other]
    host.localPackageRuntimeWarnings = {[local.name]: [{message: "Old warning"}], [other.name]: []}
    host.localPackageTestResults = {[`${local.name}/test`]: "running", [`${other.name}/test`]: "running"}
    const unregister = vi.spyOn(LocalPackageWorkerClient.prototype, "unregister").mockResolvedValue(undefined)
    const reload = vi.spyOn(host, "reloadEditor").mockImplementation(async (packages: any) => { host.installedPackages = packages })
    await editor.updateComplete
    editor.shadowRoot!.querySelector("app-ribbon")!.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label: `package-toggle:${local.name}`}, bubbles: true, composed: true,
    }))
    await vi.waitFor(() => expect(host.localPackages).toEqual([other]))
    await vi.waitFor(() => expect(host.localPackagesLoading).toBe(false))
    expect(reload).toHaveBeenCalledWith([other])
    expect(host.installedPackages).toEqual([other])
    expect(host.localPackageManager.records.has("local-id")).toBe(false)
    expect(unregister).toHaveBeenCalledWith("local-id")
    expect(dispose).toHaveBeenCalledOnce()
    expect(host.selectedLocalPackageName).toBe(other.name)
    expect(host.localPackageRuntimeWarnings).toEqual({[other.name]: []})
    expect(host.localPackageTestResults).toEqual({[`${other.name}/test`]: "running"})
    await host.removeDeveloperPackage(other.name)
    expect(host.selectedLocalPackageName).toBe("")
    expect(host.localPackages).toEqual([])
  })

  it("keeps the local source if disabling its installed package fails", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const record = {id: "local-id", directory: {}, package: demoPackage, enabled: true, revision: 0, warnings: []}
    host.localPackageManager.records.set(record.id, record)
    host.localPackages = [demoPackage]
    host.installedPackages = [demoPackage]
    vi.spyOn(host, "reloadEditor").mockRejectedValue(new Error("Reload failed"))
    const unregister = vi.spyOn(LocalPackageWorkerClient.prototype, "unregister")
    await host.removeDeveloperPackage(demoPackage.name)
    expect(host.localPackageManager.records.get(record.id)).toBe(record)
    expect(record.enabled).toBe(true)
    expect(unregister).not.toHaveBeenCalled()
    expect(host.localPackagesLoading).toBe(false)
    expect(host.localPackageError).toBe("Reload failed")
  })

  it("retains developer sources but only shows installed packages in the ribbon", async () => {
    const {editor} = await mountEditor(editor => {
      vi.spyOn(editor as any, "restoreLocalPackages").mockResolvedValue(undefined)
    })
    const host = editor as any
    const local = {...demoPackage, developerSource: {kind: "local", path: "demo-folder"}, members: []}
    host.localPackages = [local]
    host.packages = [{...demoPackage, name: "@webwriter/published", label: "Published"}]
    await editor.updateComplete
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    await ribbon.updateComplete
    expect(ribbon.localPackages).toEqual([local])
    expect(Array.from(ribbon.shadowRoot!.querySelectorAll<RibbonButton>('ribbon-drawer[label="Packages"] ribbon-button'))
      .filter(button => button.action.startsWith("package:")).map(button => button.label)).toEqual(["Published"])
    host.installedPackages = [local]
    await editor.updateComplete
    await ribbon.updateComplete
    const buttons = Array.from(ribbon.shadowRoot!.querySelectorAll<RibbonButton>('ribbon-drawer[label="Packages"] ribbon-button'))
      .filter(button => button.action.startsWith("package:"))
    expect(buttons.map(button => button.label)).toEqual(["Demo", "Published"])
    expect(buttons[0].hasAttribute("developer-package")).toBe(true)
    expect(buttons[0].hasAttribute("active")).toBe(true)
  })

  it.each([
    {enabled: true, storage: "development-server", id: "saved", refreshing: true, busy: false, saves: true},
    {enabled: false, storage: "development-server", id: "saved", refreshing: true, busy: false, saves: false},
    {enabled: true, storage: "local", id: "saved", refreshing: true, busy: false, saves: false},
    {enabled: true, storage: "development-server", id: null, refreshing: true, busy: false, saves: false},
    {enabled: true, storage: "development-server", id: "saved", refreshing: false, busy: false, saves: false},
    {enabled: true, storage: "development-server", id: "saved", refreshing: true, busy: true, saves: false},
  ])("autosaves cloud documents after package bundle reloads only when eligible: %j", async scenario => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.settings = {...host.settings, autosaveCloudOnBundleChange: scenario.enabled}
    host.storageLocation = scenario.storage
    host.backendDocumentId = scenario.id
    host.fileOperationActive = scenario.busy
    host.fileName = "Lesson"
    host.fileFormat = "html"
    host.fileDirty = true
    const updateDocument = vi.fn().mockResolvedValue({id: "saved", title: "Lesson", format: "html", createdAt: "", updatedAt: ""})
    const createDocument = vi.fn()
    host.backendClient = {updateDocument, createDocument}
    const reload = vi.spyOn(host, "reloadEditor").mockResolvedValue(undefined)
    const execute = mockSaveSnapshot(editor, "<html><body>Updated bundle</body></html>")
    await host.localPackageManager.options.install(demoPackage, scenario.refreshing ? demoPackage.name : undefined)
    expect(reload).toHaveBeenCalledOnce()
    expect(createDocument).not.toHaveBeenCalled()
    if(scenario.saves) {
      expect(execute).toHaveBeenCalledWith({type: "prepareVersionSave", offline: false})
      expect(updateDocument).toHaveBeenCalledWith("saved", {title: "Lesson", content: "<html><body>Updated bundle</body></html>", format: "html"})
      expect(host.fileDirty).toBe(false)
    }
    else expect(updateDocument).not.toHaveBeenCalled()
  })

  it("coalesces bundle autosaves while another file operation is running", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.settings = {...host.settings, autosaveCloudOnBundleChange: true}
    host.storageLocation = "development-server"
    configureCloudStorage(host)
    host.backendDocumentId = "saved"
    const updateDocument = vi.fn().mockResolvedValue({id: "saved", title: "Lesson", format: "html", createdAt: "", updatedAt: ""})
    host.backendClient = {updateDocument}
    vi.spyOn(host, "reloadEditor").mockResolvedValue(undefined)
    mockSaveSnapshot(editor, "<html><body>Latest bundle</body></html>")
    let complete!: () => void
    const operation = host.runFileOperation(() => new Promise<void>(resolve => {complete = resolve}))
    await host.localPackageManager.options.install(demoPackage, demoPackage.name)
    await host.localPackageManager.options.install(demoPackage, demoPackage.name)
    expect(updateDocument).not.toHaveBeenCalled()
    complete()
    await operation
    expect(updateDocument).toHaveBeenCalledOnce()
    expect(host.fileOperationActive).toBe(false)
  })

  it("does not autosave a different cloud document when it changes during serialization", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.settings = {...host.settings, autosaveCloudOnBundleChange: true}
    host.storageLocation = "development-server"
    configureCloudStorage(host)
    host.backendDocumentId = "original"
    const updateDocument = vi.fn()
    host.backendClient = {updateDocument}
    vi.spyOn(host, "reloadEditor").mockResolvedValue(undefined)
    let serialize!: (snapshot: {source: string, checkpointId: string}) => void
    const execute = vi.spyOn(editor, "execute").mockReturnValue(new Promise(resolve => {serialize = resolve}))
    const reportFileError = vi.spyOn(host, "reportFileError")
    const installation = host.localPackageManager.options.install(demoPackage, demoPackage.name)
    await vi.waitFor(() => expect(execute).toHaveBeenCalled())
    host.backendDocumentId = "replacement"
    serialize({source: "<html><body>Original</body></html>", checkpointId: "original-checkpoint"})
    await installation
    expect(reportFileError).not.toHaveBeenCalled()
    expect(updateDocument).not.toHaveBeenCalled()
    expect(host.backendDocumentId).toBe("replacement")
  })

  it("proxies only registered local package resources from the isolated frame", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const frameOrigin = host.frameShellURL("editor", 0).split("/frame-shell.html")[0]
    const id = "test-package"
    const url = `${frameOrigin}/__webwriter/local-packages/${id}/widget.js`
    const send = async () => {
      const channel = new MessageChannel()
      const result = new Promise<any>(resolve => { channel.port1.onmessage = event => {
        channel.port1.close()
        channel.port2.close()
        resolve(event.data)
      } })
      host.handleEditorMessage(new MessageEvent("message", {source: iframe.contentWindow, origin: frameOrigin,
        data: {type: "frame-local-package-request", bridgeNonce: host.bridgeNonce, url, method: "GET"},
        ports: [channel.port2]}))
      return result
    }
    expect((await send()).status).toBe(404)
    host.localPackageManager.records.set(id, {id})
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("export {}", {
      headers: {"Content-Type": "application/javascript"},
    }))
    const response = await send()
    expect(response.status).toBe(200)
    expect(new TextDecoder().decode(response.body)).toBe("export {}")
    expect(fetch).toHaveBeenCalledWith(new URL(url.replace(frameOrigin, location.origin)).href, {method: "GET"})
    host.localPackageManager.records.delete(id)
  })

  it("picks, serves, watches, and enables a built local package", async () => {
    const directory = localPackageDirectory()
    vi.stubGlobal("showDirectoryPicker", vi.fn().mockResolvedValue(directory))
    const start = vi.spyOn(LocalPackageWorkerClient.prototype, "start").mockResolvedValue({} as never)
    const register = vi.spyOn(LocalPackageWorkerClient.prototype, "register").mockResolvedValue(undefined)
    const {editor} = await mountEditor()
    const reload = vi.spyOn(editor as any, "reloadEditor").mockImplementation(async (...args: unknown[]) => {
      ;(editor as any).installedPackages = args[0] as WebWriterPackage[]
    })

    const search = await widgetSearch(editor)
    search.shadowRoot!.querySelectorAll<HTMLButtonElement>(".local-package-actions button")[0].click()
    await vi.waitFor(() => expect((editor as any).localPackagesLoading).toBe(false))

    expect(start).toHaveBeenCalledTimes(1)
    expect(register).toHaveBeenCalledWith(expect.any(String), directory)
    const packages = (editor as any).localPackages as WebWriterPackage[]
    expect(packages).toHaveLength(1)
    expect(packages[0]).toMatchObject({name: "@local/demo", version: "0.1.0"})
    expect(packages[0].scripts[0]).toContain("/__webwriter/local-packages/")
    expect(packages[0].scripts[0]).toContain("revision=0")
    expect(reload).toHaveBeenCalledWith([packages[0]])
    expect((editor as any).localPackageError).toBe("")
    expect((editor as any).selectedLocalPackageName).toBe("@local/demo")

    await editor.updateComplete
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.selectTool("Review")
    await toolbox.updateComplete
    toolbox.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Checks & Tests"]')!.click()
    await editor.updateComplete
    const console = editor.shadowRoot!.querySelector("bottom-detail-panel")!
    await console.updateComplete
    expect(console.localPackages).toEqual(packages)
    expect(console.shadowRoot!.querySelector('.local-packages-drawer')).not.toBeNull()
  })

  it.each([true, false])("adds sibling local packages through widget search with ribbon expanded=%s", async expanded => {
    const alpha = Object.assign(localPackageDirectory(true, "@local/alpha"), {name: "alpha"})
    const broken = Object.assign(localPackageDirectory(), {name: "broken"})
    const demo = localPackageDirectory()
    const unrelated = {kind: "directory", name: "notes", getFileHandle: vi.fn().mockRejectedValue(new DOMException("", "NotFoundError"))}
    const dependency = {kind: "directory", name: "node_modules", getFileHandle: vi.fn()}
    const parent = {
      name: "packages",
      async *values() {yield* [demo, unrelated, broken, {kind: "file", name: "package.json"}, dependency, alpha]},
    }
    const picker = vi.fn().mockResolvedValue(parent)
    vi.stubGlobal("showDirectoryPicker", picker)
    vi.spyOn(LocalPackageWorkerClient.prototype, "start").mockResolvedValue({} as never)
    const register = vi.spyOn(LocalPackageWorkerClient.prototype, "register").mockImplementation(async (_id, directory) => {
      if(directory === broken) throw new Error("Folder registration failed")
    })
    const {editor} = await mountEditor()
    const host = editor as any
    const reload = vi.spyOn(host, "reloadEditor").mockResolvedValue(undefined)
    const search = await widgetSearch(editor, expanded)
    search.shadowRoot!.querySelectorAll<HTMLButtonElement>(".local-package-actions button")[1].click()

    expect(picker).toHaveBeenCalledExactlyOnceWith({id: "webwriter-develop-package-parent", mode: "readwrite"})
    expect(host.localPackagesLoading).toBe(true)
    await vi.waitFor(() => expect(host.localPackagesLoading).toBe(false))
    expect(register.mock.calls.map(([, directory]) => directory)).toEqual([alpha, broken, demo])
    expect(dependency.getFileHandle).not.toHaveBeenCalled()
    expect(host.localPackages.map((pkg: WebWriterPackage) => pkg.name)).toEqual(["@local/alpha", "@local/demo"])
    expect(reload).toHaveBeenCalledExactlyOnceWith(host.localPackages)
    expect(host.localPackageError).toBe("broken: Folder registration failed")
  })

  it("reports when a parent folder has no packages and ignores picker cancellation", async () => {
    const picker = vi.fn()
      .mockResolvedValueOnce({name: "empty", values: async function* () {}})
      .mockRejectedValueOnce(new DOMException("", "AbortError"))
    vi.stubGlobal("showDirectoryPicker", picker)
    const {editor} = await mountEditor()
    const host = editor as any

    await host.addLocalPackage(true)
    expect(host.localPackageError).toContain("No package folders found directly inside 'empty'")
    expect(host.localPackages).toEqual([])
    expect(host.localPackagesLoading).toBe(false)

    await host.addLocalPackage(true)
    expect(host.localPackageError).toBe("")
    expect(host.localPackagesLoading).toBe(false)
  })

  it("selects a local package without inserting it", async() => {
    vi.stubGlobal("showDirectoryPicker", vi.fn().mockResolvedValue(localPackageDirectory()))
    vi.spyOn(LocalPackageWorkerClient.prototype, "start").mockResolvedValue({} as never)
    vi.spyOn(LocalPackageWorkerClient.prototype, "register").mockResolvedValue(undefined)
    const {editor} = await mountEditor()
    vi.spyOn(editor as any, "reloadEditor").mockResolvedValue(undefined)
    await (editor as any).addLocalPackage()
    const insert = vi.spyOn(editor as any, "installAndInsertPackage").mockResolvedValue(undefined)

    ;(editor as any).handleRibbonButtonClick(new CustomEvent("ribbon-button-click", {
      detail: {label: "local-package-select:@local/demo"},
    }))

    expect((editor as any).selectedLocalPackageName).toBe("@local/demo")
    expect(insert).not.toHaveBeenCalled()
  })

  it("honors the global package auto-reload setting", async() => {
    vi.stubGlobal("showDirectoryPicker", vi.fn().mockResolvedValue(localPackageDirectory()))
    vi.spyOn(LocalPackageWorkerClient.prototype, "start").mockResolvedValue({} as never)
    vi.spyOn(LocalPackageWorkerClient.prototype, "register").mockResolvedValue(undefined)
    const {editor} = await mountEditor()
    const reload = vi.spyOn(editor as any, "reloadEditor").mockResolvedValue(undefined)
    await (editor as any).addLocalPackage()
    reload.mockClear()

    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    const setAutoReload = (autoReloadPackages: boolean) => ribbon.dispatchEvent(new CustomEvent("app-settings-change", {
      detail: {...(editor as any).settings, autoReloadPackages},
    }))
    setAutoReload(false)
    await (editor as any).localPackageManager.refresh([...(editor as any).localPackageManager.records.keys()][0])

    expect((editor as any).settings.autoReloadPackages).toBe(false)
    expect(reload).not.toHaveBeenCalled()
    setAutoReload(true)
    await (editor as any).localPackageManager.refresh([...(editor as any).localPackageManager.records.keys()][0])
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it("uses the Search widgets refresh to reload local packages even with auto-reload off", async () => {
    const directory = Object.assign(localPackageDirectory(), {requestPermission: vi.fn(async () => "granted")})
    vi.stubGlobal("showDirectoryPicker", vi.fn().mockResolvedValue(directory))
    vi.spyOn(LocalPackageWorkerClient.prototype, "start").mockResolvedValue({} as never)
    vi.spyOn(LocalPackageWorkerClient.prototype, "register").mockResolvedValue(undefined)
    const {editor} = await mountEditor()
    const host = editor as any
    const reload = vi.spyOn(host, "reloadEditor").mockResolvedValue(undefined)
    await host.addLocalPackage()
    reload.mockClear()
    host.localPackageManager.autoReload = false
    await vi.waitFor(() => expect(host.packagesLoading).toBe(false))
    const catalog = vi.spyOn(host.packageRegistry, "search").mockResolvedValue([])
    const search = await widgetSearch(editor)
    search.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Refresh list"]')!.click()
    expect(directory.requestPermission).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(host.localPackagesLoading).toBe(false))
    expect(reload).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({
      scripts: [expect.stringContaining("revision=1")],
    })])
    expect(catalog).toHaveBeenCalled()
  })

  it("restores persisted directory handles and reloads their packages", async() => {
    const queryPermission = vi.fn().mockResolvedValue("granted")
    const requestPermission = vi.fn().mockResolvedValue("granted")
    const directory = Object.assign(localPackageDirectory(), {queryPermission, requestPermission})
    vi.spyOn(LocalPackageWorkerClient.prototype, "storedDirectories").mockResolvedValue([{id: "persisted", handle: directory as any}])
    const start = vi.spyOn(LocalPackageWorkerClient.prototype, "start").mockResolvedValue({} as never)
    const editor = new DomEditor()
    const watch = vi.spyOn((editor as any).localPackageManager, "watch").mockResolvedValue(undefined)
    const reload = vi.spyOn(editor as any, "reloadEditor").mockResolvedValue(undefined)

    await (editor as any).restoreLocalPackages()

    expect(start).toHaveBeenCalledTimes(1)
    expect(watch).toHaveBeenCalledTimes(1)
    expect((editor as any).localPackages).toHaveLength(1)
    expect((editor as any).selectedLocalPackageName).toBe("@local/demo")
    expect(reload).toHaveBeenCalledWith([expect.objectContaining({name: "@local/demo"})])
    expect(queryPermission).toHaveBeenCalledWith({mode: "read"})
    expect(requestPermission).not.toHaveBeenCalled()
  })

  it("keeps inaccessible restored folders visible with a recovery error", async() => {
    const directory = {
      name: "private-package",
      kind: "directory",
      getFileHandle: async() => { throw Object.assign(new Error("Denied"), {name: "NotAllowedError"}) },
      getDirectoryHandle: async() => { throw Object.assign(new Error("Denied"), {name: "NotAllowedError"}) },
    } as unknown as FileSystemDirectoryHandle
    vi.spyOn(LocalPackageWorkerClient.prototype, "storedDirectories").mockResolvedValue([{id: "private", handle: directory as any}])
    vi.spyOn(LocalPackageWorkerClient.prototype, "start").mockResolvedValue({} as never)
    const editor = new DomEditor()
    vi.spyOn((editor as any).localPackageManager, "watch").mockResolvedValue(undefined)
    vi.spyOn(editor as any, "reloadEditor").mockResolvedValue(undefined)

    await (editor as any).restoreLocalPackages()

    expect((editor as any).localPackages[0].label).toBe("private-package")
    expect((editor as any).selectedLocalPackageName).toBe("@local/private-package")
    expect((editor as any).localPackageError).toContain("Click Refresh")
  })

  it("keeps a restored folder visible without prompting when permission needs renewal", async() => {
    const directory = Object.assign(localPackageDirectory(), {
      queryPermission: vi.fn().mockResolvedValue("prompt"),
      requestPermission: vi.fn().mockResolvedValue("denied"),
    })
    const getFileHandle = vi.spyOn(directory, "getFileHandle")
    vi.spyOn(LocalPackageWorkerClient.prototype, "storedDirectories").mockResolvedValue([{id: "private", handle: directory as any}])
    vi.spyOn(LocalPackageWorkerClient.prototype, "start").mockResolvedValue({} as never)
    const editor = new DomEditor()
    vi.spyOn((editor as any).localPackageManager, "watch").mockResolvedValue(undefined)
    vi.spyOn(editor as any, "reloadEditor").mockResolvedValue(undefined)

    await (editor as any).restoreLocalPackages()

    expect(getFileHandle).not.toHaveBeenCalled()
    expect(directory.requestPermission).not.toHaveBeenCalled()
    expect((editor as any).localPackages[0].label).toBe("demo-package")
    expect((editor as any).localPackageError).toContain("Click Refresh")
  })

  it("keeps a package without a bundle visible and ready for its first build", async () => {
    vi.stubGlobal("showDirectoryPicker", vi.fn().mockResolvedValue(localPackageDirectory(false)))
    vi.spyOn(LocalPackageWorkerClient.prototype, "start").mockResolvedValue({} as never)
    vi.spyOn(LocalPackageWorkerClient.prototype, "register").mockResolvedValue(undefined)
    const {editor} = await mountEditor()
    const reload = vi.spyOn(editor as any, "reloadEditor").mockResolvedValue(undefined)

    await (editor as any).addLocalPackage()

    expect((editor as any).localPackages).toHaveLength(1)
    expect((editor as any).localPackages[0].members).toEqual([])
    expect((editor as any).localPackageError).toContain("has no bundle yet")
    expect(reload).not.toHaveBeenCalled()
  })

  it("automatically enables the package when its first bundle appears", async () => {
    const bundle = {current: false}
    vi.stubGlobal("showDirectoryPicker", vi.fn().mockResolvedValue(localPackageDirectory(bundle)))
    vi.spyOn(LocalPackageWorkerClient.prototype, "start").mockResolvedValue({} as never)
    vi.spyOn(LocalPackageWorkerClient.prototype, "register").mockResolvedValue(undefined)
    const {editor} = await mountEditor()
    const reload = vi.spyOn(editor as any, "reloadEditor").mockImplementation(async (...args: unknown[]) => {
      ;(editor as any).installedPackages = args[0] as WebWriterPackage[]
    })
    await (editor as any).addLocalPackage()
    const record = [...(editor as any).localPackageManager.records.values()][0] as any

    bundle.current = true
    record.monitor.options.onChange()

    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    const pkg = (editor as any).localPackages[0] as WebWriterPackage
    expect(pkg.members).toHaveLength(1)
    expect(pkg.scripts[0]).toContain("revision=1")
    expect((editor as any).localPackageError).toBe("")
  })

  it("queues another refresh when the package changes during a reload", async () => {
    const {editor} = await mountEditor()
    let finishFirst!: () => void
    const firstRefresh = new Promise<void>(resolve => { finishFirst = resolve })
    const manager = (editor as any).localPackageManager
    manager.records.set("local-id", {id: "local-id", package: demoPackage, directory: {}, revision: 0, warnings: [], enabled: true})
    const perform = vi.spyOn(manager, "performRefresh")
      .mockImplementationOnce(() => firstRefresh)
      .mockResolvedValue(undefined)

    const refreshing = manager.refresh("local-id") as Promise<void>
    await vi.waitFor(() => expect(perform).toHaveBeenCalledTimes(1))
    const queued = manager.refresh("local-id") as Promise<void>
    finishFirst()
    await Promise.all([refreshing, queued])

    expect(perform).toHaveBeenCalledTimes(2)
  })

  it("treats a cancelled folder picker as a no-op", async () => {
    vi.stubGlobal("showDirectoryPicker", vi.fn().mockRejectedValue(new DOMException("Cancelled", "AbortError")))
    const {editor} = await mountEditor()

    await (editor as any).addLocalPackage()

    expect((editor as any).localPackages).toEqual([])
    expect((editor as any).localPackageError).toBe("")
  })

  it("reports unsupported folder access and worker registration failures", async () => {
    vi.stubGlobal("showDirectoryPicker", undefined)
    const {editor} = await mountEditor()
    await (editor as any).addLocalPackage()
    expect((editor as any).localPackageError).toContain("cannot open local package folders")

    vi.stubGlobal("showDirectoryPicker", vi.fn().mockResolvedValue(localPackageDirectory()))
    vi.spyOn(LocalPackageWorkerClient.prototype, "start").mockRejectedValue(new Error("Worker registration failed"))
    await (editor as any).addLocalPackage()
    expect((editor as any).localPackageError).toBe("Worker registration failed")
  })

  it("reports denied folder access without leaving the picker busy", async () => {
    vi.stubGlobal("showDirectoryPicker", vi.fn().mockRejectedValue(Object.assign(new Error("Denied"), {name: "NotAllowedError"})))
    const {editor} = await mountEditor()

    await (editor as any).addLocalPackage()

    expect((editor as any).localPackageError).toBe("Denied")
    expect((editor as any).localPackagesLoading).toBe(false)
  })

  it("keeps a denied package folder visible so it can recover after reauthorization", async () => {
    const directory = {
      name: "private-package",
      kind: "directory",
      getFileHandle: async () => { throw Object.assign(new Error("Denied"), {name: "NotAllowedError"}) },
      getDirectoryHandle: async () => { throw Object.assign(new Error("Denied"), {name: "NotAllowedError"}) },
    } as unknown as FileSystemDirectoryHandle
    vi.stubGlobal("showDirectoryPicker", vi.fn().mockResolvedValue(directory))
    vi.spyOn(LocalPackageWorkerClient.prototype, "start").mockResolvedValue({} as never)
    vi.spyOn(LocalPackageWorkerClient.prototype, "register").mockResolvedValue(undefined)
    const {editor} = await mountEditor()

    await (editor as any).addLocalPackage()

    expect((editor as any).localPackages).toHaveLength(1)
    expect((editor as any).localPackages[0].label).toBe("private-package")
    expect((editor as any).localPackageError).toContain("Select the folder again")
    expect([...(editor as any).localPackageManager.records.values()][0].monitor).toBeTruthy()
  })
})
