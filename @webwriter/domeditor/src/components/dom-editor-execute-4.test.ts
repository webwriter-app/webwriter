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

describe("DomEditor.execute() (part 4)", () => {
  it.each([false, true])("preserves custom cells and popup ownership in table outlines (isolated frame: %s)", async isolated => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const source = iframe.contentDocument!
    source.body.innerHTML = '<div class="ww-popup"><button popovertarget="note">Open</button></div>'
      + '<table><tbody><tr><td is="custom-cell"><p>Custom</p></td><td id="note" class="ww-popup-content" popover><p>Popup</p></td><td></td></tr></tbody></table>'
    source.querySelector("td:last-child")!.append(source.createElementNS("urn:custom", "td"))
    if(isolated) {
      host.editorOpaque = true
      vi.spyOn(host, "isEditorMessage").mockReturnValue(true)
      window.dispatchEvent(new MessageEvent("message", {source: iframe.contentWindow, data: frameUpdate(host, source)}))
      host.editorDocument = null
    }
    const tree = host.buildDocumentTree() as DocumentTreeItem
    expect(tree.children[0]).toMatchObject({name: "Popup", children: [
      {name: "Popup Content", path: [1, 0, 0, 1], children: [{name: "Paragraph", path: [1, 0, 0, 1, 0]}]},
    ]})
    expect(tree.children[1].children.map(item => item.path)).toEqual([[1, 0, 0, 0], [1, 0, 0, 2, 0]])
    expect(tree.children[1].children[0].children).toMatchObject([{name: "Paragraph", path: [1, 0, 0, 0, 0]}])
  })

  it.each([false, true])("selects another cell's media from the table outline and follows updates (isolated frame: %s)", async isolated => {
    const {editor, iframe, editorWindow} = await mountEditor()
    const host = editor as any
    const live = iframe.contentDocument!
    live.body.innerHTML = '<table><tbody><tr><td><p>Current cell</p></td><td><img src="other.png"></td></tr></tbody></table>'
    host.editorOpaque = isolated
    vi.spyOn(host, "isEditorMessage").mockReturnValue(true)
    const publish = async () => {
      if(isolated) window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: frameUpdate(host, live)}))
      else await new Promise(resolve => setTimeout(resolve, 0))
      await editor.updateComplete
    }
    await publish()
    host.selectionPath = [{path: [], name: "Document"}, {path: [0], name: "Table"}, {path: [0, 0, 0, 0, 0], name: "Paragraph"}]
    await editor.updateComplete
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    await breadcrumb.updateComplete
    const openTable = async () => {
      breadcrumb.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Show Table tree"]')!.click()
      await editor.updateComplete
      await breadcrumb.updateComplete
      const menu = breadcrumb.shadowRoot!.querySelector<RibbonMenu>("#document-tree")!
      await menu.updateComplete
      return menu
    }
    const menu = await openTable()
    expect(menu.groups[0].buttons.map(button => typeof button === "string" ? button : button.action))
      .toEqual(["outline:0,0,0,0,0", "outline:0,0,0,1,0"])
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    menu.shadowRoot!.querySelector<HTMLButtonElement>('[data-action="outline:0,0,0,1,0"]')!.click()
    expect(execute).toHaveBeenCalledWith({type: "selectNode", path: [0, 0, 0, 1, 0]})

    live.querySelector("img")!.replaceWith(live.createElement("video"))
    await publish()
    const updatedMenu = await openTable()
    expect(updatedMenu.groups[0].buttons).toContainEqual(expect.objectContaining({label: "Video", action: "outline:0,0,0,1,0"}))
  })

  it("shows the popup and its native parts in the document tree", async () => {
    const {editor, iframe} = await mountEditor()
    iframe.contentDocument!.body.innerHTML = '<div class="ww-popup"><button popovertarget="note">Open</button><!--keep--><div id="note" popover="auto"><p>Content</p></div></div>'
    const tree = (editor as unknown as {buildDocumentTree(): DocumentTreeItem}).buildDocumentTree()
    expect(tree.children).toMatchObject([{name: "Popup", path: [0, 0], children: [
      {name: "Popup Content", path: [0, 2], children: [{name: "Paragraph", path: [0, 2, 0]}]},
    ]}])
  })
  it("places a linked dialog below its inline toggle in the document tree", async () => {
    const {editor, iframe} = await mountEditor()
    iframe.contentDocument!.body.innerHTML = '<p><span class="ww-popup"><button popovertarget="note">Open</button></span></p><div class="ww-popup-content" id="note" role="dialog" popover="auto"><p>Content</p></div>'
    const tree = (editor as unknown as {buildDocumentTree(): DocumentTreeItem}).buildDocumentTree()
    expect(tree.children[0].children).toMatchObject([{name: "Popup", path: [0, 0, 0], children: [
      {name: "Popup Content", path: [1], children: [{name: "Paragraph", path: [1, 0]}]},
    ]}])
    expect(tree.children).toHaveLength(1)
  })

  it("keeps linked Popup Content beneath Popup when authored siblings have another order", async () => {
    const {editor, iframe} = await mountEditor()
    iframe.contentDocument!.body.innerHTML = '<p><span class="ww-popup"><span id="note" popover>Content</span><!--keep--><button popovertarget="note">Open</button><b>Other</b></span></p>'
    const tree = (editor as unknown as {buildDocumentTree(): DocumentTreeItem}).buildDocumentTree()
    expect(tree.children[0].children).toMatchObject([{name: "Popup", path: [0, 0, 2], children: [
      {name: "Popup Content", path: [0, 0, 0]},
    ]}])
    expect(iframe.contentDocument!.body.querySelector(".ww-popup")!.childNodes).toHaveLength(4)
  })

  it("treats graphics as outline leaves while preserving surrounding authored paths", async () => {
    const {editor, iframe} = await mountEditor()
    const body=iframe.contentDocument!.body
    body.innerHTML='<blockquote><!--keep--><figure><svg viewBox="0 0 100 100"><title>Drawing</title><defs><linearGradient id="paint"></linearGradient></defs><g><rect width="100" height="100"></rect><text>Label</text><svg><circle r="5"></circle></svg><foreignObject><div><p>Embedded text</p><test-widget></test-widget></div></foreignObject></g></svg><figcaption>Caption</figcaption></figure><p>After</p></blockquote>'
    const before=body.innerHTML
    const tree = (editor as unknown as {buildDocumentTree(): DocumentTreeItem}).buildDocumentTree()
    expect(tree.children).toEqual([
      {path:[0,1],name:"Graphic",icon:"Graphic",children:[],sections:[{path:[0],type:"blockquote",name:"Quote",icon:"Quote"}]},
      {path:[0,2],name:"Paragraph",icon:"Paragraph",children:[],sections:[{path:[0],type:"blockquote",name:"Quote",icon:"Quote"}]},
    ])
    expect(body.innerHTML).toBe(before)
  })

  it("preserves section, figure, and mark semantics in outline tree data", async () => {
    const {editor, iframe} = await mountEditor()
    iframe.contentDocument!.body.innerHTML = "<blockquote><p><b>hello</b><img></p><blockquote></blockquote><figure><img><figcaption>Caption</figcaption></figure></blockquote>"
    const tree = (editor as unknown as {buildDocumentTree(): DocumentTreeItem}).buildDocumentTree()
    expect(tree.children.map(item => ({path: item.path, name: item.name}))).toEqual([
      {path: [0, 0], name: "Paragraph"}, {path: [0, 2], name: "Image"},
    ])
  })

  it("keeps canvas and slide layout entries in outline menu data", async () => {
    const {editor, iframe} = await mountEditor()
    const body = iframe.contentDocument!.body
    body.className = "ww-canvas"
    body.innerHTML = "<p>Canvas content</p>"
    const canvasTree = (editor as unknown as {buildDocumentTree(): DocumentTreeItem}).buildDocumentTree()
    expect(canvasTree).toMatchObject({path: [], name: "Canvas", icon: "Canvas", children: [
      {path: [0], name: "Paragraph", children: []},
    ]})

    body.className = "ww-slides"
    body.innerHTML = '<div class="ww-slides-viewport"><!--keep--><section class="ww-slide"><p>One</p></section><section class="ww-slide"><blockquote><p>Two</p></blockquote></section><section class="ww-slide"></section></div><nav class="ww-slides-navigation"><a>1</a><a>2</a><a>3</a></nav>'
    const slidesTree = (editor as unknown as {buildDocumentTree(): DocumentTreeItem}).buildDocumentTree()
    expect(slidesTree).toEqual({path: [], name: "Slides", icon: "Presentation", children: [
      {path: [0, 1], name: "Slide 1", icon: "Rectangle", numberedName: {source: "Slide {number}", number: 1}, children: [
        {path: [0, 1, 0], name: "Paragraph", icon: "Paragraph", children: []},
      ]},
      {path: [0, 2], name: "Slide 2", icon: "Rectangle", numberedName: {source: "Slide {number}", number: 2}, children: [{path: [0, 2, 0, 0], name: "Paragraph", icon: "Paragraph", children: [], sections: [
        {path: [0, 2, 0], type: "blockquote", name: "Quote", icon: "Quote"},
      ]}]},
      {path: [0, 3], name: "Slide 3", icon: "Rectangle", numberedName: {source: "Slide {number}", number: 3}, children: []},
    ]})
  })

  it("omits starting-view elements from a canvas outline without changing authored paths or DOM", async () => {
    const {editor, iframe} = await mountEditor()
    const body = iframe.contentDocument!.body
    body.className = "ww-canvas"
    body.innerHTML = '<!--keep--><div class="ww-canvas-starting-view"></div><p>Before</p><div class="ww-canvas-starting-view"></div><test-widget></test-widget><p>After</p><div class="ww-canvas-starting-view" is="custom-start-view"><p>Custom</p></div><blockquote><p>Nested</p></blockquote>'
    const before = body.innerHTML
    const tree = (editor as unknown as {buildDocumentTree(): DocumentTreeItem}).buildDocumentTree()
    expect(tree.children.map(item => item.path)).toEqual([[2], [4], [5], [6], [7, 0]])
    expect(tree.children.map(item => item.name)).toEqual(["Paragraph", "Widget", "Paragraph", "Section", "Paragraph"])
    expect(tree.sections).toBeUndefined()
    expect(body.innerHTML).toBe(before)
  })

  it("keeps the starting view out of a full-page widget outline", async () => {
    const {editor, iframe} = await mountEditor()
    const body = iframe.contentDocument!.body
    body.innerHTML = '<example-plane role="document"><div class="ww-canvas-starting-view"></div><p>Item</p></example-plane>'
    const tree = (editor as unknown as {buildDocumentTree(): DocumentTreeItem}).buildDocumentTree()
    expect(tree.children.map(item => item.path)).toEqual([[0, 1]])
  })

  it("keeps board columns, cards, and widget sections in outline menu data", async () => {
    const {editor, iframe} = await mountEditor()
    const body = iframe.contentDocument!.body
    body.className = "ww-board"
    body.innerHTML = '<section class="ww-board-column"><h2>Backlog</h2><!--keep--><article class="ww-board-card"><p>First</p><blockquote><custom-widget>Widget</custom-widget></blockquote></article><article class="ww-board-card"><p>Second</p></article></section><section class="ww-board-column"><h2>Done</h2><article class="ww-board-card"><p>Third</p></article></section>'
    const tree = (editor as unknown as {buildDocumentTree(): DocumentTreeItem}).buildDocumentTree()
    expect(tree).toEqual({path: [], name: "Board", icon: "Columns", children: [
      {path: [0], name: "Column 1", icon: "BoardColumn", numberedName: {source: "Column {number}", number: 1}, children: [
        {path: [0, 0], name: "Column Heading", icon: "Heading", children: []},
        {path: [0, 2], name: "Card 1", icon: "BoardCard", numberedName: {source: "Card {number}", number: 1}, children: [
          {path: [0, 2, 0], name: "Paragraph", icon: "Paragraph", children: []},
          {path: [0, 2, 1, 0], name: "Widget", icon: "Packages", literalName: true, children: [], sections: [
            {path: [0, 2, 1], type: "blockquote", name: "Quote", icon: "Quote"},
          ]},
        ]},
        {path: [0, 3], name: "Card 2", icon: "BoardCard", numberedName: {source: "Card {number}", number: 2}, children: [
          {path: [0, 3, 0], name: "Paragraph", icon: "Paragraph", children: []},
        ]},
      ]},
      {path: [1], name: "Column 2", icon: "BoardColumn", numberedName: {source: "Column {number}", number: 2}, children: [
        {path: [1, 0], name: "Column Heading", icon: "Heading", children: []},
        {path: [1, 1], name: "Card 1", icon: "BoardCard", numberedName: {source: "Card {number}", number: 1}, children: [
          {path: [1, 1, 0], name: "Paragraph", icon: "Paragraph", children: []},
        ]},
      ]},
    ]})
  })

  it("projects hotspot popups under images using their actual authored paths", async () => {
    const {editor, iframe} = await mountEditor()
    const body = iframe.contentDocument!.body
    body.innerHTML = '<figure><picture><img usemap="#plan"></picture><figcaption>Plan</figcaption></figure><map name="plan"><span><!--keep--><area popovertarget="one"><area interestfor="two"><area popovertarget="one"></span></map><div id="one" popover><p>One</p></div><span id="two" popover>Two</span>'
    const before = body.innerHTML
    const tree = (editor as unknown as {buildDocumentTree(): DocumentTreeItem}).buildDocumentTree()
    expect(tree.children).toHaveLength(1)
    expect(tree.children[0]).toMatchObject({name: "Image", path: [0], children: [
      {name: "Popup", icon: "Popup", path: [2], children: [{name: "Paragraph", path: [2, 0]}]},
      {name: "Popup", icon: "Popup", path: [3], children: []},
    ]})
    expect(body.innerHTML).toBe(before)
  })

  it("hides picture implementation images and media sources from outline data", async () => {
    const {editor, iframe} = await mountEditor()
    iframe.contentDocument!.body.innerHTML = '<picture><source srcset="small.png"><img src="large.png"></picture><video><source src="movie.mp4"></video>'
    const tree = (editor as unknown as {buildDocumentTree(): DocumentTreeItem}).buildDocumentTree()
    expect(tree.children.map(child => child.name)).toEqual(["Image", "Video"])
    expect(tree.children.map(child => child.children)).toEqual([[], []])
  })

})
