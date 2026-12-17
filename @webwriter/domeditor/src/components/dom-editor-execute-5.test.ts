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

describe("DomEditor.execute() (part 5)", () => {
  it.each([false, true])("hides data blocks from the breadcrumb outline (isolated frame: %s)", async isolated => {
    const {editor, iframe, editorWindow} = await mountEditor()
    const host = editor as any
    host.editorOpaque = isolated
    vi.spyOn(host, "isEditorMessage").mockReturnValue(true)
    const live = iframe.contentDocument!
    live.body.innerHTML = '<test-widget><script type="application/json" slot="data">{"choice":""}</script></test-widget><test-widget><script type="application/xml"><state/></script><!--keep--><p>Visible child</p></test-widget>'
    const publish = async () => {
      if(isolated) window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: frameUpdate(host, live)}))
      else await new Promise(resolve => setTimeout(resolve, 0))
      await editor.updateComplete
    }
    await publish()
    window.dispatchEvent(new MessageEvent("message", {
      source: editorWindow,
      data: {type: selectionChangeEvent, detail: {path: [{path: [], name: "Document"}, {path: [0], name: "Widget"}]}},
    }))
    await editor.updateComplete
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    await breadcrumb.updateComplete

    expect(host.documentTree.children.map((item: DocumentTreeItem) => item.children)).toEqual([
      [], [expect.objectContaining({name: "Paragraph", path: [1, 2]})],
    ])
    expect(breadcrumb.shadowRoot!.querySelector('[aria-label="Show Widget tree"]')).toBeNull()
    const block = live.body.querySelector<HTMLScriptElement>("script[slot=data]")!
    expect(block.textContent).toBe('{"choice":""}')

    block.type = "text/javascript"
    await publish()
    expect(host.documentTree.children[0].children.map((item: DocumentTreeItem) => item.path)).toEqual([[0, 0]])
    await breadcrumb.updateComplete
    expect(breadcrumb.shadowRoot!.querySelector('[aria-label="Show Widget tree"]')).not.toBeNull()
    block.type = "application/json"
    await publish()
    expect(host.documentTree.children[0].children).toEqual([])
    await breadcrumb.updateComplete
    expect(breadcrumb.shadowRoot!.querySelector('[aria-label="Show Widget tree"]')).toBeNull()
  })

  it("opens the outline from a breadcrumb separator and preserves the full path", async () => {
    const {editor, iframe, editorWindow} = await mountEditor()
    iframe.contentDocument!.body.innerHTML = "<blockquote><ul><li><p></p></li></ul><blockquote></blockquote></blockquote>"
    window.dispatchEvent(new MessageEvent("message", {data: {type: selectionChangeEvent, detail: {path: [
      {path: [], name: "Document", icon: "Document"},
      {path: [0, 0], name: "List", icon: "List", sections: [{path: [0], type: "blockquote", name: "Quote", icon: "Quote"}]},
      {path: [0, 0, 0], name: "List Item", icon: "Lists"},
      {path: [0, 0, 0, 0], name: "Paragraph", icon: "Paragraph"},
    ]}}, source: editorWindow}))
    await editor.updateComplete
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    await breadcrumb.updateComplete
    breadcrumb.shadowRoot!.querySelectorAll<HTMLButtonElement>(".separator-trigger")[1].click()
    await editor.updateComplete
    await breadcrumb.updateComplete
    expect(breadcrumb.treeOpen).toBe(true)
    expect(Array.from(breadcrumb.shadowRoot!.querySelectorAll(".breadcrumb-list .item-label"), item => item.textContent)).toEqual([
      "Document", "List", "List Item", "Paragraph",
    ])
    expect(breadcrumb.shadowRoot!.querySelector("ribbon-menu#document-tree")).not.toBeNull()
  })

  it.each([false, true])("collapses the breadcrumb tree only for authored document changes (isolated frame: %s)", async isolated => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const doc = iframe.contentDocument!
    doc.body.innerHTML = "<section><custom-widget><p>Original</p></custom-widget><!--comment--></section>"
    await new Promise(resolve => setTimeout(resolve, 0))
    await editor.updateComplete
    if(isolated) {
      host.documentTreeObserver.disconnect()
      host.editorOpaque = true
      vi.spyOn(host, "isEditorMessage").mockReturnValue(true)
    }
    const flush = async () => {
      if(isolated) window.dispatchEvent(new MessageEvent("message", {source: iframe.contentWindow,
        data: frameUpdate(host, doc)}))
      await new Promise(resolve => setTimeout(resolve, 0))
      await editor.updateComplete
      await breadcrumb.updateComplete
    }
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    await breadcrumb.updateComplete
    const openTree = async () => {
      breadcrumb.shadowRoot!.querySelector<HTMLButtonElement>(".separator-trigger")!.click()
      await editor.updateComplete
      await breadcrumb.updateComplete
      expect(breadcrumb.treeOpen).toBe(true)
    }
    await openTree()
    await flush()
    expect(breadcrumb.treeOpen).toBe(true)
    doc.body.classList.add("◆test-marker")
    await flush()
    expect(breadcrumb.treeOpen).toBe(true)
    doc.body.classList.remove("◆test-marker")
    await flush()
    expect(breadcrumb.treeOpen).toBe(true)

    for(const change of [
      () => { doc.querySelector("p")!.firstChild!.textContent = "Edited" },
      () => { doc.querySelector("custom-widget")!.setAttribute("option", "changed") },
      () => { doc.querySelector("section")!.append(doc.createElement("aside")) },
      () => { doc.head.append(doc.createElement("meta")) },
    ]) {
      change()
      await flush()
      expect(breadcrumb.treeOpen).toBe(false)
      expect(host.breadcrumbVisible).toBe(true)
      await openTree()
    }
  })

  it("closes the outline popup on editor pointer interaction", async () => {
    const {editor, iframe} = await mountEditor()
    const focus = vi.spyOn(iframe, "focus")
    iframe.contentDocument!.body.innerHTML = "<div><p></p></div>"
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    await breadcrumb.updateComplete
    breadcrumb.shadowRoot!.querySelector<HTMLButtonElement>(".separator-trigger")!.click()
    await editor.updateComplete
    await breadcrumb.updateComplete
    expect(breadcrumb.treeOpen).toBe(true)

    iframe.contentDocument!.dispatchEvent(new Event("pointerdown", {bubbles: true}))
    await editor.updateComplete
    await breadcrumb.updateComplete

    expect(breadcrumb.treeOpen).toBe(false)
    expect(breadcrumb.shadowRoot!.querySelector("#document-tree")).toBeNull()
    expect(focus).toHaveBeenCalledWith({preventScroll: true})
  })

  it("prevents breadcrumb pointer interactions from focusing its controls", async () => {
    const {editor, iframe} = await mountEditor()
    iframe.contentDocument!.body.innerHTML = "<div><p></p></div>"
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    await breadcrumb.updateComplete

    const expectPointerDownToBePrevented = (button: HTMLButtonElement) => {
      const event = new MouseEvent("pointerdown", {bubbles: true, cancelable: true, composed: true, button: 0})
      expect(button.dispatchEvent(event)).toBe(false)
      expect(event.defaultPrevented).toBe(true)
    }

    Array.from(breadcrumb.shadowRoot!.querySelectorAll<HTMLButtonElement>("button"))
      .forEach(expectPointerDownToBePrevented)

    breadcrumb.shadowRoot!.querySelector<HTMLButtonElement>(".separator-trigger")!.click()
    await breadcrumb.updateComplete

    Array.from(breadcrumb.shadowRoot!.querySelectorAll<HTMLButtonElement>("button"))
      .forEach(expectPointerDownToBePrevented)
  })

  it("selects the node represented by a clicked breadcrumb item", async () => {
    const {editor, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)

    window.dispatchEvent(new MessageEvent("message", {
      data: {
        type: selectionChangeEvent,
        detail: {path: [{path: [], name: "Document"}, {path: [0], name: "Paragraph"}]},
      },
      source: editorWindow,
    }))
    await editor.updateComplete
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    await breadcrumb.updateComplete
    breadcrumb.shadowRoot!.querySelectorAll<HTMLButtonElement>("button.item")[1].click()

    expect(execute).toHaveBeenCalledWith({type: "selectNode", path: [0]})
  })

  it.each([
    {selector: "button.item[data-path='0,0']", action: {type: "selectNode", path: [0, 0]}},
    {selector: "button.section-item", action: {type: "selectSection", path: [0]}},
  ])("opens the Edit toolbox on a double click that triggers $action.type", async ({selector, action}) => {
    const {editor, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    window.dispatchEvent(new MessageEvent("message", {
      data: {
        type: selectionChangeEvent,
        detail: {path: [
          {path: [], name: "Document"},
          {path: [0, 0], name: "Paragraph", sections: [{path: [0], type: "blockquote", name: "Quote"}]},
        ]},
      },
      source: editorWindow,
    }))
    await editor.updateComplete
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    await breadcrumb.updateComplete
    const button = breadcrumb.shadowRoot!.querySelector<HTMLButtonElement>(selector)!
    const pane = toolbox.shadowRoot!.querySelector<HTMLElement>(".toolbox-pane")!

    button.dispatchEvent(new MouseEvent("click", {bubbles: true, detail: 1}))
    await toolbox.updateComplete
    expect(execute).toHaveBeenCalledWith(action)
    expect(pane.hidden).toBe(true)

    execute.mockClear()
    button.dispatchEvent(new MouseEvent("click", {bubbles: true, detail: 2}))
    await vi.waitFor(() => expect(pane.hidden).toBe(false))
    expect(execute).toHaveBeenCalledWith(action)
    expect(toolbox.activeTool).toBe("Edit")
  })

  it("indicates node and capture selection on breadcrumb items", async () => {
    const {editor, editorWindow} = await mountEditor()
    const detail = {
      path: [{path: [], name: "Document"}, {path: [0], name: "Widget", icon: "Packages"}],
      nodeSelected: true,
      capture: true,
    }

    window.dispatchEvent(new MessageEvent("message", {
      data: {type: selectionChangeEvent, detail},
      source: editorWindow,
    }))
    await editor.updateComplete
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    await breadcrumb.updateComplete
    await toolbox.updateComplete

    const items = breadcrumb.shadowRoot!.querySelectorAll<HTMLButtonElement>("button.item")
    expect(items[0].classList.contains("node-selected")).toBe(false)
    expect(items[1].classList.contains("node-selected")).toBe(true)
    expect(items[0].classList.contains("capture-selected")).toBe(false)
    expect(items[1].classList.contains("capture-selected")).toBe(true)
    const styles = (DomEditorBreadcrumb.styles as unknown as {cssText: string}).cssText
    expect(styles).toContain("text-decoration-style: dotted")
    expect(styles).toContain("text-decoration-style: solid")
    expect(styles).toContain("#38bdf8")
    expect(toolbox.shadowRoot!.querySelector<HTMLButtonElement>('button[data-tool="Edit"]')!
      .querySelector(".toolbox-tab-label")?.textContent).toBe("Widget")

    breadcrumb.shadowRoot!.querySelector<HTMLButtonElement>(".separator-trigger")!.click()
    await breadcrumb.updateComplete
    const outline = breadcrumb.shadowRoot!.querySelector<RibbonMenu>("#document-tree")!
    expect(outline.groups[0].buttons[0]).toMatchObject({label: "Paragraph", action: "outline:0", selected: true})

    window.dispatchEvent(new MessageEvent("message", {
      data: {type: selectionChangeEvent, detail: {...detail, capture: false}},
      source: editorWindow,
    }))
    await editor.updateComplete
    await breadcrumb.updateComplete
    const updatedItems = breadcrumb.shadowRoot!.querySelectorAll<HTMLButtonElement>("button.item")
    expect(updatedItems[1].classList.contains("capture-selected")).toBe(false)
    expect(updatedItems[1].classList.contains("node-selected")).toBe(true)
    expect(breadcrumb.shadowRoot!.querySelector<RibbonMenu>("#document-tree")!.groups[0].buttons[0]).toMatchObject({selected: true})

    for(const selection of [
      {nodeSelected: false},
      {nodeSelected: false, gap: {parentPath: [], offset: 0}},
    ]) {
      window.dispatchEvent(new MessageEvent("message", {
        data: {type: selectionChangeEvent, detail: {...detail, capture: false, ...selection}},
        source: editorWindow,
      }))
      await editor.updateComplete
      await breadcrumb.updateComplete
      const unmarkedItems = breadcrumb.shadowRoot!.querySelectorAll<HTMLButtonElement>("button.item")
      expect(unmarkedItems[1].classList.contains("node-selected")).toBe(false)
      expect(unmarkedItems[1].classList.contains("capture-selected")).toBe(false)
      expect(breadcrumb.shadowRoot!.querySelector<RibbonMenu>("#document-tree")!.groups[0].buttons[0]).toMatchObject({selected: true})
    }
  })

  it("keeps graphic controls and text marks stable while editing an SVG label", async () => {
    const {editor, editorWindow} = await mountEditor()
    const selection = {path: [{path: [], name: "Document"}, {path: [0], name: "Graphic"}],
      capture: true, graphic: {active: true, capture: true, mode: "select", selectionCount: 1}}
    const post = async (type: string, detail: unknown) => {
      window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: {type, detail}}))
      await editor.updateComplete
    }
    await post(selectionChangeEvent, selection)
    const keyboard = editor.shadowRoot!.querySelector<ShapeKeyboard>("dom-editor-shape-keyboard")!
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    for(let update = 0; update < 3; update++) {
      await post(markStateChangeEvent, {canMark: true, svgText: true, marks: ["b"]})
      expect(editor.shadowRoot!.querySelector("dom-editor-shape-keyboard")).toBe(keyboard)
      expect((editor as any).captureSelection).toBe(true)
      expect(keyboard.insertionDisabled).toBe(true)
      await post(selectionChangeEvent, selection)
      expect(ribbon.canMark).toBe(true)
      expect(ribbon.marks).toEqual(["b"])
      expect(editor.shadowRoot!.querySelector("dom-editor-shape-keyboard")).toBe(keyboard)
    }
    await post(markStateChangeEvent, {canMark: false, marks: []})
    expect(editor.shadowRoot!.querySelector("dom-editor-shape-keyboard")).toBe(keyboard)
    expect((editor as any).captureSelection).toBe(true)
    await post(selectionChangeEvent, {...selection, graphic: {...selection.graphic, selectionCount: 0}})
    expect(editor.shadowRoot!.querySelector("dom-editor-shape-keyboard")).toBe(keyboard)
    expect(ribbon.canMark).toBe(false)
    expect(keyboard.insertionDisabled).toBe(false)
    await post(markStateChangeEvent, {canMark: true, marks: []})
    expect(editor.shadowRoot!.querySelector("dom-editor-shape-keyboard")).toBeNull()
    expect((editor as any).captureSelection).toBe(false)
  })

  it.each([true, false])("keeps block formula font controls and selection stable (capture: %s)", async capture => {
    const {editor, editorWindow} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    const selection = {path: [{path: [], name: "Document"}, {path: [0], name: "Formula"}],
      nodeSelected: true, capture, math: {active: true, display: "block"}}
    const styles = {"font-family": '"Libertinus Math", math', "font-size": "24px"}
    const post = async (type: string, detail: object) => {
      window.dispatchEvent(new MessageEvent("message", {data: {type, detail}, source: editorWindow}))
      await editor.updateComplete
      await ribbon.updateComplete
      await breadcrumb.updateComplete
    }
    await post(selectionChangeEvent, selection)
    const keyboard = editor.shadowRoot!.querySelector("dom-editor-math-keyboard")
    for(let update = 0; update < 3; update++) {
      await post(markStateChangeEvent, {canMark: true, marks: [], styles})
      expect(breadcrumb.nodeSelected).toBe(true)
      expect(breadcrumb.capture).toBe(capture)
      expect(editor.shadowRoot!.querySelector("dom-editor-math-keyboard")).toBe(keyboard)
      await post(selectionChangeEvent, selection)
      expect(ribbon.canMark).toBe(true)
      expect(ribbon.markStyles).toEqual(styles)
      for(const name of ["font-family", "font-size"]) {
        const picker = ribbon.shadowRoot!.querySelector<RibbonCombobox>(`ribbon-combobox[name="${name}"]`)!
        expect(picker.disabled).toBe(false)
      }
    }
    await post(selectionChangeEvent, {path: [selection.path[0], {path: [1], name: "Image"}], capture: true})
    expect(ribbon.canMark).toBe(false)
    expect(ribbon.markStyles).toEqual({})
    expect(editor.shadowRoot!.querySelector("dom-editor-math-keyboard")).toBeNull()
  })

  it("never applies text and node or gap selection states together", async () => {
    const {editor, editorWindow} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    const path = [{path: [], name: "Document"}, {path: [0], name: "Paragraph"}]

    window.dispatchEvent(new MessageEvent("message", {
      data: {type: markStateChangeEvent, detail: {canMark: true, marks: []}},
      source: editorWindow,
    }))
    await editor.updateComplete
    expect(ribbon.canMark).toBe(true)

    window.dispatchEvent(new MessageEvent("message", {
      data: {type: selectionChangeEvent, detail: {path, nodeSelected: true}},
      source: editorWindow,
    }))
    await editor.updateComplete
    await breadcrumb.updateComplete
    expect(ribbon.canMark).toBe(false)
    expect(breadcrumb.nodeSelected).toBe(true)

    window.dispatchEvent(new MessageEvent("message", {
      data: {type: markStateChangeEvent, detail: {canMark: true, marks: []}},
      source: editorWindow,
    }))
    await editor.updateComplete
    await breadcrumb.updateComplete
    expect(ribbon.canMark).toBe(true)
    expect(breadcrumb.nodeSelected).toBe(false)

    window.dispatchEvent(new MessageEvent("message", {
      data: {type: selectionChangeEvent, detail: {path, gap: {parentPath: [], offset: 0}}},
      source: editorWindow,
    }))
    await editor.updateComplete
    await breadcrumb.updateComplete
    expect(ribbon.canMark).toBe(false)
    expect(breadcrumb.nodeSelected).toBe(false)
    expect(breadcrumb.gap).toEqual({parentPath: [], offset: 0})
  })

  it.each(["canvas", "slides"] as const)("keeps marks enabled for %s node selections", async mode => {
    const {editor, editorWindow} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    const path = [{path: [], name: "Document"}, {path: [0], name: "Paragraph"}]
    const post = async (type: string, detail: object) => {
      window.dispatchEvent(new MessageEvent("message", {data: {type, detail}, source: editorWindow}))
      await editor.updateComplete
      await ribbon.updateComplete
      await breadcrumb.updateComplete
    }
    const layout = {mode, canConvert: true, zoom: 1}
    await post(markStateChangeEvent, {canMark: true, spatialSelection: "[[0]]", marks: ["b"]})
    await post(selectionChangeEvent, {path, nodeSelected: true, spatialSelection: "[[0]]", documentLayout: layout})
    expect(ribbon.canMark).toBe(true)
    expect(ribbon.marks).toEqual(["b"])
    expect(breadcrumb.nodeSelected).toBe(true)
    const bold = ribbon.shadowRoot!.querySelector("ribbon-button[action='mark:b']")!
    expect(bold.hasAttribute("disabled")).toBe(false)

    await post(selectionChangeEvent, {path: [path[0], {path: [1], name: "Image"}],
      capture: true, spatialSelection: "[[1]]", documentLayout: layout})
    expect(ribbon.canMark).toBe(false)
    expect(bold.hasAttribute("disabled")).toBe(true)
    expect(breadcrumb.nodeSelected).toBe(true)
  })

  it("starts and ends an element hover from a breadcrumb item", async () => {
    const {editor, iframe} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    await breadcrumb.updateComplete
    const item = breadcrumb.shadowRoot!.querySelector<HTMLButtonElement>("button.item")!

    item.dispatchEvent(new MouseEvent("mouseenter"))
    await editor.updateComplete
    expect(iframe.classList.contains("root-hovered")).toBe(true)
    item.dispatchEvent(new MouseEvent("mouseleave"))
    await editor.updateComplete
    expect(iframe.classList.contains("root-hovered")).toBe(false)

    expect(execute).toHaveBeenNthCalledWith(1, {type: "hoverNode", path: []})
    expect(execute).toHaveBeenNthCalledWith(2, {type: "hoverNode", path: null})
  })

  it("outlines the document while its toolbox drawer heading is hovered", async () => {
    const {editor, iframe} = await mountEditor()
    vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.dispatchEvent(new CustomEvent("toolbox-element-hover", {detail: {path: []}}))
    await editor.updateComplete
    expect(iframe.classList.contains("root-hovered")).toBe(true)
    toolbox.dispatchEvent(new CustomEvent("toolbox-element-hover", {detail: null}))
    await editor.updateComplete
    expect(iframe.classList.contains("root-hovered")).toBe(false)
  })

  it("hides the AI bar, tab, and open sidebar when AI is disabled in settings", async () => {
    const {editor} = await mountEditor(editor => Object.assign(editor, {backendState: "connected"}))
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    await ribbon.updateComplete
    ribbon.shadowRoot!.querySelector('ribbon-tab[label="File"]')!.shadowRoot!.querySelector<HTMLButtonElement>("button")!.click()
    await ribbon.updateComplete
    const menu = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    await menu.updateComplete
    menu.shadowRoot!.querySelector<HTMLButtonElement>('[title="Settings"]')!.click()
    await ribbon.updateComplete
    const panel = ribbon.shadowRoot!.querySelector("settings-panel")!
    toolbox.selectTool("AI")
    ribbon.expanded = false
    await ribbon.updateComplete
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.hidden).toBe(false)
    panel.dispatchEvent(new CustomEvent("settings-change", {detail: {...ribbon.settings, disableAI: true}, bubbles: true, composed: true}))
    await editor.updateComplete
    await ribbon.updateComplete
    await toolbox.updateComplete
    await editor.updateComplete
    expect(ribbon.shadowRoot!.querySelector(".ai-chat-panel")).toBeNull()
    expect(toolbox.shadowRoot!.querySelector('[data-tool="AI"]')).toBeNull()
    expect(toolbox.activeTool).toBeNull()
    expect(toolbox.hidden).toBe(true)
    expect(JSON.parse(localStorage.getItem(APP_SETTINGS_STORAGE_KEY)!).disableAI).toBe(true)
    panel.dispatchEvent(new CustomEvent("settings-change", {detail: {...ribbon.settings, disableAI: false}, bubbles: true, composed: true}))
    await editor.updateComplete
    await ribbon.updateComplete
    await toolbox.updateComplete
    expect(ribbon.shadowRoot!.querySelector(".ai-chat-panel")).not.toBeNull()
    expect(toolbox.shadowRoot!.querySelector('[data-tool="AI"]')).not.toBeNull()
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    expect(getComputedStyle(toolbox).width).toBe("250px")
  })

  it("opens AI in the toolbox or a closable sidebar and synchronizes the prompt", async () => {
    const {editor} = await mountEditor(editor => Object.assign(editor, {backendState: "connected"}))
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    await toolbox.updateComplete
    await ribbon.updateComplete
    expect([...toolbox.shadowRoot!.querySelectorAll("[role=tab]")].map(tab => tab.getAttribute("data-tool"))).toEqual(["Edit", "AI", "Review"])
    toolbox.selectTool("AI")
    await editor.updateComplete
    await ribbon.updateComplete
    await toolbox.updateComplete
    expect(ribbon.aiChatOpen).toBe(true)
    expect(toolbox.hidden).toBe(false)
    const bar = ribbon.shadowRoot!.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
    const chat = toolbox.shadowRoot!.querySelector<HTMLTextAreaElement>(".ai-toolbox-content textarea")!
    bar.value = "Help with my document"
    bar.dispatchEvent(new InputEvent("input", {bubbles: true}))
    await ribbon.updateComplete
    expect(chat.value).toBe(bar.value)
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".brand")!.click()
    await ribbon.updateComplete
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.aiSidebar).toBe(true)
    expect(toolbox.hidden).toBe(false)
    expect(toolbox.activeTool).toBe("AI")
    toolbox.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Close Ask AI"]')!.click()
    await ribbon.updateComplete
    await editor.updateComplete
    await toolbox.updateComplete
    expect(ribbon.aiChatOpen).toBe(false)
    expect(toolbox.hidden).toBe(true)
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-chat-brand-button")!.click()
    await ribbon.updateComplete
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.activeTool).toBe("AI")
    expect(toolbox.hidden).toBe(false)
    expect(chat.value).toBe(bar.value)
    ribbon.expanded = true
    await ribbon.updateComplete
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.aiSidebar).toBe(false)
    toolbox.selectTool("Edit")
    await ribbon.updateComplete
    expect(ribbon.aiChatOpen).toBe(false)
  })

  it("hides the breadcrumb when the ribbon is collapsed", async () => {
    const {editor} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    const breadcrumb = editor.shadowRoot!.querySelector("dom-editor-breadcrumb")!

    expect(getComputedStyle(breadcrumb).display).not.toBe("none")
    expect(getComputedStyle(breadcrumb).height).toBe("30px")
    ribbon.expanded = false
    await ribbon.updateComplete

    expect(getComputedStyle(breadcrumb).display).toBe("none")
  })

  it("keeps the breadcrumb and toolbox bars at 30px while the outline popup is open", async () => {
    const {editor, iframe} = await mountEditor()
    iframe.contentDocument!.body.innerHTML = "<div><p></p></div>"
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    const tabs = toolbox.shadowRoot!.querySelector<HTMLElement>(".toolbox-tabs")!
    await breadcrumb.updateComplete
    expect(getComputedStyle(breadcrumb).height).toBe("30px")
    expect(getComputedStyle(tabs).height).toBe("30px")
    expect(getComputedStyle(breadcrumb).backgroundColor).toBe("transparent")
    expect(getComputedStyle(breadcrumb).borderBottomColor).toBe("transparent")
    breadcrumb.shadowRoot!.querySelector<HTMLButtonElement>(".separator-trigger")!.click()
    await editor.updateComplete
    await breadcrumb.updateComplete
    expect(breadcrumb.treeOpen).toBe(true)
    expect(getComputedStyle(breadcrumb).height).toBe("30px")
    expect(getComputedStyle(tabs).height).toBe("30px")
    expect(breadcrumb.shadowRoot!.querySelector("#document-tree")).not.toBeNull()
    expect(Array.from(breadcrumb.shadowRoot!.querySelectorAll(".breadcrumb-list .item-label"), item => item.textContent)).toEqual(["Document"])
  })

  it("collapses the breadcrumb tree when the ribbon is collapsed", async () => {
    const {editor, iframe} = await mountEditor()
    iframe.contentDocument!.body.innerHTML = "<div><p></p></div>"

    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    await breadcrumb.updateComplete
    breadcrumb.shadowRoot!.querySelector<HTMLButtonElement>(".separator-trigger")!.click()
    await editor.updateComplete
    await breadcrumb.updateComplete
    expect(breadcrumb.treeOpen).toBe(true)

    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    ribbon.expanded = false
    await ribbon.updateComplete
    await editor.updateComplete
    await breadcrumb.updateComplete

    expect(breadcrumb.treeOpen).toBe(false)
  })

  it("prevents pointer interactions from focusing ribbon controls", async () => {
    const {editor} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    const button = ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".brand")!
    const event = new MouseEvent("pointerdown", {bubbles: true, cancelable: true, composed: true, button: 0})

    expect(button.dispatchEvent(event)).toBe(false)
    expect(event.defaultPrevented).toBe(true)
  })

  it("keeps Style advanced options open when clicking between paragraphs in the editor frame", async () => {
    const {editor, iframe, editorWindow} = await mountEditor()
    vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const doc = iframe.contentDocument!
    doc.body.innerHTML = "<p>First</p><p>Second</p>"
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    const drawer = () => toolbox.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Style"]')!
    await drawer().updateComplete
    drawer().shadowRoot!.querySelector<HTMLButtonElement>(".drawer-toggle")!.click()
    for(const index of [0, 1, 0]) {
      const paragraph = doc.querySelectorAll("p")[index]
      paragraph.dispatchEvent(new MouseEvent("pointerdown", {bubbles: true, button: 0}))
      doc.getSelection()!.setBaseAndExtent(paragraph.firstChild!, 0, paragraph.firstChild!, 0)
      window.dispatchEvent(new MessageEvent("message", {
        data: {type: selectionChangeEvent, detail: {path: [
          {path: [], name: "Document"}, {path: [index], name: "Paragraph"},
        ]}}, source: editorWindow,
      }))
      await editor.updateComplete
      await toolbox.updateComplete
      await drawer().updateComplete
      await drawer().updateComplete
      expect(drawer().shadowRoot!.querySelector(".drawer-toggle")!.getAttribute("aria-expanded")).toBe("true")
    }
  })

  it("keeps the fixed mark area mounted while selecting text", async () => {
    const {editor, iframe, editorWindow} = await mountEditor()
    const frameDocument = iframe.contentDocument!
    frameDocument.body.innerHTML = "<p>hello</p><p>world</p>"
    const firstParagraph = frameDocument.querySelectorAll("p")[0]
    const secondParagraph = frameDocument.querySelectorAll("p")[1]
    const text = firstParagraph.firstChild!
    const selection = frameDocument.getSelection()!
    selection.setBaseAndExtent(text, 0, text, 3)

    window.dispatchEvent(new MessageEvent("message", {
      data: {
        type: markStateChangeEvent,
        detail: {canMark: true, marks: []},
      },
      source: editorWindow,
    }))
    window.dispatchEvent(new MessageEvent("message", {
      data: {
        type: selectionChangeEvent,
        detail: {
          path: [
            {path: [], name: "Document"},
            {path: [0], name: "Paragraph"},
          ],
        },
      },
      source: editorWindow,
    }))
    await editor.updateComplete

    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Formatting"]')!
    await drawer.updateComplete
    expect(drawer.shadowRoot!.querySelector(".drawer-toggle")).toBeNull()
    expect(drawer.hasAttribute("drawer-open")).toBe(false)

    firstParagraph.dispatchEvent(new MouseEvent("pointerdown", {bubbles: true, button: 0}))
    expect(drawer.hasAttribute("drawer-open")).toBe(false)

    selection.setBaseAndExtent(secondParagraph.firstChild!, 0, secondParagraph.firstChild!, 3)
    secondParagraph.dispatchEvent(new MouseEvent("pointerdown", {bubbles: true, button: 0}))
    await drawer.updateComplete
    expect(drawer.hasAttribute("drawer-open")).toBe(false)
  })

  it("routes a Formula structure menu item to a prefilled formula insertion", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    ribbon.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label: "insert-math:frac"}, bubbles: true, composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({type: "insertMath", structure: "frac"})
  })

  it.each([1, 2])("allows shape keyboard previews for %s selected graphic elements", async selectionCount => {
    const {editor, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    vi.spyOn(editor as any, "focusEditor").mockImplementation(() => {})
    const select = async (count: number) => {
      window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: {
        type: selectionChangeEvent, detail: {path: [], graphic: {active: true, capture: true, mode: "select", selectionCount: count}},
      }}))
      await editor.updateComplete
      await editor.shadowRoot!.querySelector<ShapeKeyboard>("dom-editor-shape-keyboard")!.updateComplete
    }
    await select(selectionCount)
    const keyboard = editor.shadowRoot!.querySelector<ShapeKeyboard>("dom-editor-shape-keyboard")!
    expect(keyboard.insertionDisabled).toBe(false)
    expect(keyboard.keyboardInputDisabled).toBe(false)
    const detail = {type: "keydown", key: "1", code: "Digit1", altKey: false, shiftKey: true, capsLock: false, repeat: false}
    const relay = () => window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: {type: shapeKeyboardInputEvent, detail}}))
    relay()
    expect(execute).toHaveBeenCalledWith({type: "setGraphicShapePreview", shape: "text-box",
      paint: {}, code: "Digit1", key: "1"})
    execute.mockClear()
    const key = keyboard.shadowRoot!.querySelector<HTMLButtonElement>(".key")!
    key.dispatchEvent(new KeyboardEvent("keydown", {key: "1", code: "Digit1", altKey: false, shiftKey: true, bubbles: true, composed: true}))
    expect(execute).not.toHaveBeenCalled()
    const ellipse = keyboard.shadowRoot!.querySelector<HTMLButtonElement>('.key[title="Ellipse"]')!
    expect(ellipse.disabled).toBe(false)
    expect(ellipse.getAttribute("draggable")).toBe("true")
    ellipse.click()
    expect(execute).toHaveBeenCalledExactlyOnceWith({type: "addGraphicShape", shape: "ellipse", paint: {fill: keyboard.paint.fill}})
    execute.mockClear()
    await select(0)
    expect(keyboard.insertionDisabled).toBe(false)
    expect(keyboard.keyboardInputDisabled).toBe(false)
    relay()
    expect(keyboard.activePage).toBe("Basic")
    expect(execute).not.toHaveBeenCalled()
  })

  it("cycles shape tabs from the document bridge and host Tab keys while captured", async () => {
    const {editor, editorWindow} = await mountEditor()
    window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: {
      type: selectionChangeEvent, detail: {path: [], graphic: {active: true, capture: true, mode: "select"}},
    }}))
    await editor.updateComplete
    const keyboard = editor.shadowRoot!.querySelector<ShapeKeyboard>("dom-editor-shape-keyboard")!
    await keyboard.updateComplete
    window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: {
      type: shapeKeyboardInputEvent, detail: {type: "keydown", key: "Tab", code: "Tab", altKey: false, shiftKey: false, capsLock: false, repeat: false},
    }}))
    await keyboard.updateComplete
    expect(keyboard.activePage).toBe("Advanced")
    const tab = new KeyboardEvent("keydown", {key: "Tab", code: "Tab", shiftKey: true, bubbles: true, cancelable: true})
    document.body.dispatchEvent(tab)
    await keyboard.updateComplete
    expect(tab.defaultPrevented).toBe(true)
    expect(keyboard.activePage).toBe("Basic")
    keyboard.dispatchEvent(new CustomEvent("shape-keyboard-close", {bubbles: true, composed: true}))
    await editor.updateComplete
    const hidden = new KeyboardEvent("keydown", {key: "Tab", code: "Tab", bubbles: true, cancelable: true})
    document.body.dispatchEvent(hidden)
    expect(hidden.defaultPrevented).toBe(false)
  })

  it("routes shape keys from the document bridge and host keyboard, respecting hidden and text editing states", async () => {
    const {editor, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    vi.spyOn(editor as any, "focusEditor").mockImplementation(() => {})
    window.dispatchEvent(new MessageEvent("message", {
      data: {type: selectionChangeEvent, detail: {path: [], graphic: {active: true, capture: true, mode: "select"}}}, source: editorWindow,
    }))
    await editor.updateComplete
    const keyboard = editor.shadowRoot!.querySelector<ShapeKeyboard>("dom-editor-shape-keyboard")!
    keyboard.activePage = "Advanced"
    await keyboard.updateComplete
    const detail = {type: "keydown", key: "q", code: "KeyQ", altKey: false, shiftKey: true, capsLock: false, repeat: false}
    const relay = (input = detail, source: Window | null = editorWindow) => window.dispatchEvent(new MessageEvent("message", {
      data: {type: shapeKeyboardInputEvent, detail: input}, source,
    }))
    relay()
    await keyboard.updateComplete
    const shape = keyboard.shadowRoot!.querySelector<HTMLButtonElement>('[aria-keyshortcuts="q"]')!
    shape.click()
    expect(execute).toHaveBeenCalledTimes(2)
    expect(execute.mock.calls[0][0]).toMatchObject({type: "setGraphicShapePreview", shape: "block-arc", code: "KeyQ", key: "q"})
    expect(execute.mock.calls[1][0]).toMatchObject({type: "addGraphicShape", shape: "block-arc"})
    execute.mockClear()
    relay(detail, window)
    expect(execute).not.toHaveBeenCalled()
    relay({...detail, type: "keyup", shiftKey: false})
    await keyboard.updateComplete
    expect(keyboard.activePage).toBe("Advanced")
    expect(execute).toHaveBeenCalledWith({type: "setGraphicShapePreview", shape: null, paint: undefined, code: undefined, key: undefined})
    execute.mockClear()
    shape.dispatchEvent(new KeyboardEvent("keydown", {key: "q", code: "KeyQ", altKey: false, shiftKey: true, bubbles: true, composed: true, cancelable: true}))
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({type: "setGraphicShapePreview", shape: "block-arc"}))
    shape.dispatchEvent(new KeyboardEvent("keyup", {key: "q", code: "KeyQ", bubbles: true, composed: true, cancelable: true}))
    expect(execute).toHaveBeenLastCalledWith(expect.objectContaining({type: "setGraphicShapePreview", shape: null}))
    execute.mockClear()
    document.body.dispatchEvent(new KeyboardEvent("keydown", {key: "q", code: "KeyQ", ctrlKey: true, bubbles: true, cancelable: true}))
    document.body.dispatchEvent(new KeyboardEvent("keydown", {key: "q", code: "KeyQ", metaKey: true, bubbles: true, cancelable: true}))
    expect(execute).not.toHaveBeenCalled()
    const input = document.createElement("input")
    editor.shadowRoot!.append(input)
    input.dispatchEvent(new KeyboardEvent("keydown", {key: "q", code: "KeyQ", bubbles: true, composed: true}))
    expect(execute).not.toHaveBeenCalled()
    relay()
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({type: "setGraphicShapePreview", shape: "block-arc"}))
    execute.mockClear()
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    window.dispatchEvent(new Event("blur"))
    await Promise.resolve()
    expect(keyboard.shadowRoot!.querySelector('.key[aria-pressed="true"]')).not.toBeNull()
    vi.spyOn(document, "hasFocus").mockReturnValue(false)
    window.dispatchEvent(new Event("blur"))
    await Promise.resolve()
    await keyboard.updateComplete
    expect(keyboard.shadowRoot!.querySelector('.key[aria-pressed="true"]')).toBeNull()
    execute.mockClear()
    relay()
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({type: "setGraphicShapePreview", shape: "block-arc"}))
    execute.mockClear()
    ;(editor as any).svgText = true
    await editor.updateComplete
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({type: "setGraphicShapePreview", shape: null}))
    execute.mockClear()
    relay()
    expect(execute).not.toHaveBeenCalled()
    ;(editor as any).svgText = false
    await editor.updateComplete
    relay()
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({type: "setGraphicShapePreview", shape: "block-arc"}))
    execute.mockClear()
    keyboard.dispatchEvent(new CustomEvent("shape-keyboard-close", {bubbles: true, composed: true}))
    await editor.updateComplete
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({type: "setGraphicShapePreview", shape: null}))
    execute.mockClear()
    relay()
    expect(execute).not.toHaveBeenCalled()
  })

  it.each(["select", "draw", "lines", "curves"] as const)("routes graphic %s mode through the editor action", async mode => {
    const {editor, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    vi.spyOn(editor as unknown as {focusEditor(): void}, "focusEditor").mockImplementation(() => {})
    window.dispatchEvent(new MessageEvent("message", {
      data: {type: selectionChangeEvent, detail: {
        path: [{path: [], name: "Document"}, {path: [0], name: "Graphic"}],
        graphic: {active: true, capture: true, mode: mode === "select" ? "draw" : "select"},
      }}, source: editorWindow,
    }))
    await editor.updateComplete
    const keyboard = editor.shadowRoot!.querySelector<ShapeKeyboard>("dom-editor-shape-keyboard")!
    await keyboard.updateComplete
    const modeButton = mode === "select"
      ? keyboard.shadowRoot!.querySelector<HTMLButtonElement>(".tabs button")!
      : [...keyboard.shadowRoot!.querySelectorAll<HTMLButtonElement>(".drawing-mode")]
        .find(button => button.textContent?.trim() === (mode === "draw" ? "Freehand" : mode === "lines" ? "Lines" : "Curves"))!
    modeButton.click()
    expect(execute).toHaveBeenCalledWith(mode !== "select"
      ? {type: "setGraphicMode", mode, paint: keyboard.paint}
      : {type: "setGraphicMode", mode})
  })

  it.each(["draw", "lines", "curves"] as const)("updates %s paint from the keyboard presets and opacity control", async mode => {
    const {editor, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    window.dispatchEvent(new MessageEvent("message", {
      data: {type: selectionChangeEvent, detail: {
        path: [{path: [], name: "Document"}, {path: [0], name: "Graphic"}],
        graphic: {active: true, capture: true, mode},
      }}, source: editorWindow,
    }))
    await editor.updateComplete
    const keyboard = editor.shadowRoot!.querySelector<ShapeKeyboard>("dom-editor-shape-keyboard")!
    await keyboard.updateComplete
    const paint = {fill: "#ffffff", stroke: "#5b9bd5", "stroke-width": "8", opacity: "1"}
    keyboard.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="#5b9bd5, 8 px brush"]')!.click()
    expect(execute).toHaveBeenCalledWith({type: "setGraphicDrawPaint", paint})
    const opacity = keyboard.shadowRoot!.querySelector<HTMLInputElement>('[aria-label="Drawing opacity"]')!
    opacity.value = "0.5"
    opacity.dispatchEvent(new Event("input", {bubbles: true, composed: true}))
    expect(execute).toHaveBeenLastCalledWith({type: "setGraphicDrawPaint", paint: {...paint, opacity: "0.5"}})
    window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: {
      type: shapeKeyboardInputEvent,
      detail: {type: "keydown", key: "œ", code: "KeyQ", altKey: true, shiftKey: false, capsLock: false, repeat: false},
    }}))
    expect(execute).toHaveBeenLastCalledWith({type: "setGraphicDrawPaint", paint: {...paint, stroke: "#ffffff", "stroke-width": "2", opacity: "0.5"}})
    const key = keyboard.shadowRoot!.querySelector<HTMLButtonElement>(".brush-grid .brush")!
    const shortcut = new KeyboardEvent("keydown", {key: "º", code: "Digit0", altKey: true, bubbles: true, composed: true, cancelable: true})
    key.dispatchEvent(shortcut)
    expect(shortcut.defaultPrevented).toBe(true)
    expect(execute).toHaveBeenLastCalledWith({type: "setGraphicDrawPaint", paint: {...paint, stroke: "#70ad47", "stroke-width": "1", opacity: "0.5"}})
  })

  it("restores the clicked session brush after temporary keys and keyboard recreation", async () => {
    const {editor, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const select = async (capture: boolean) => {
      window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: {
        type: selectionChangeEvent, detail: {path: [], ...(capture ? {graphic: {active: true, capture: true, mode: "draw"}} : {})},
      }}))
      await editor.updateComplete
    }
    await select(true)
    let keyboard = editor.shadowRoot!.querySelector<ShapeKeyboard>("dom-editor-shape-keyboard")!
    await keyboard.updateComplete
    keyboard.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="#5b9bd5, 8 px brush"]')!.click()
    await editor.updateComplete
    const saved = {...keyboard.paint}
    const input = {type: "keydown" as "keydown" | "keyup", key: "0", code: "Digit0", altKey: false, shiftKey: false, capsLock: false, repeat: false}
    const relay = (type: "keydown" | "keyup") => window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: {
      type: shapeKeyboardInputEvent, detail: {...input, type},
    }}))
    relay("keydown")
    expect(execute).toHaveBeenLastCalledWith({type: "setGraphicDrawPaint", paint: {...saved, stroke: "#70ad47", "stroke-width": "1"}})
    expect(keyboard.paint).toEqual(saved)
    relay("keyup")
    expect(execute).toHaveBeenLastCalledWith({type: "setGraphicDrawPaint", paint: saved})
    relay("keydown")
    await select(false)
    await select(true)
    keyboard = editor.shadowRoot!.querySelector<ShapeKeyboard>("dom-editor-shape-keyboard")!
    await keyboard.updateComplete
    expect(keyboard.paint).toEqual(saved)
    expect(keyboard.shadowRoot!.querySelector('.brush[aria-pressed="true"]')?.getAttribute("aria-label")).toBe("#5b9bd5, 8 px brush")
  })

  it.each(["draw", "lines", "curves"] as const)("retains the selected %s brush after drawing completion updates", async mode => {
    const {editor, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const update = () => window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: {
      type: selectionChangeEvent, detail: {path: [], graphic: {active: true, capture: true, mode, selectionCount: 0}},
    }}))
    update()
    await editor.updateComplete
    const keyboard = editor.shadowRoot!.querySelector<ShapeKeyboard>("dom-editor-shape-keyboard")!
    await keyboard.updateComplete
    keyboard.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="#5b9bd5, 8 px brush"]')!.click()
    for(let completion = 0; completion < 2; completion++) {
      update()
      await editor.updateComplete
      await keyboard.updateComplete
      expect(keyboard.shadowRoot!.querySelector('.brush[aria-pressed="true"]')?.getAttribute("aria-label")).toBe("#5b9bd5, 8 px brush")
      expect(keyboard.mode).toBe(mode)
      expect(keyboard.keyboardInputDisabled).toBe(false)
    }
    window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: {
      type: shapeKeyboardInputEvent, detail: {type: "keydown", key: "0", code: "Digit0", altKey: true, shiftKey: false, capsLock: false, repeat: false},
    }}))
    expect(execute).toHaveBeenLastCalledWith({type: "setGraphicDrawPaint", paint: {fill: "#ffffff", stroke: "#70ad47", "stroke-width": "1", opacity: "1"}})
    expect(execute.mock.calls.some(([action]) => action.type === "setGraphicMode")).toBe(false)
  })

  it("keeps the drawing tab idle after explicitly switching to selection and rearms it with a new brush", async () => {
    const {editor, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    vi.spyOn(editor as unknown as {focusEditor(): void}, "focusEditor").mockImplementation(() => {})
    const updateMode = async (mode: "select" | "curves") => {
      window.dispatchEvent(new MessageEvent("message", {
        data: {type: selectionChangeEvent, detail: {
          path: [{path: [], name: "Document"}, {path: [0], name: "Graphic"}],
          graphic: {active: true, capture: true, mode, selectionCount: mode === "select" ? 1 : 0,
            ...(mode === "select" ? {shape: "bezier"} : {})},
        }}, source: editorWindow,
      }))
      await editor.updateComplete
    }
    await updateMode("curves")
    const keyboard = editor.shadowRoot!.querySelector<ShapeKeyboard>("dom-editor-shape-keyboard")!
    await keyboard.updateComplete
    expect(execute).not.toHaveBeenCalled()
    execute.mockClear()
    await updateMode("select")
    await keyboard.updateComplete
    expect(keyboard.shadowRoot!.querySelector(".drawing-panel")!.getAttribute("aria-label")).toBe("Curves drawing")
    expect(keyboard.shadowRoot!.querySelectorAll('.brush[aria-pressed="true"]')).toHaveLength(0)
    const opacity = keyboard.shadowRoot!.querySelector<HTMLInputElement>('[aria-label="Drawing opacity"]')!
    opacity.value = "0.5"
    opacity.dispatchEvent(new Event("input", {bubbles: true, composed: true}))
    expect(execute).not.toHaveBeenCalled()
    keyboard.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="#70ad47, 8 px brush"]')!.click()
    expect(execute).toHaveBeenCalledExactlyOnceWith({type: "setGraphicMode", mode: "curves",
      paint: {fill: "#ffffff", stroke: "#70ad47", "stroke-width": "8", opacity: "0.5"}})
  })

  it("opens the touch text keyboard on a deliberate tap and supports switching to device input", async () => {
    vi.spyOn(navigator, "maxTouchPoints", "get").mockReturnValue(5)
    const {editor, editorWindow} = await mountEditor()
    const control = vi.spyOn(editor as any, "postFrameControl")
    const keyboard = () => editor.shadowRoot!.querySelector("dom-editor-text-keyboard")
    const message = async (data: object) => {
      window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data}))
      await editor.updateComplete
    }
    await message({type: selectionChangeEvent, detail: {path: [], textKeyboard: true}})
    expect(keyboard()).toBeNull()
    await message({type: "editor-text-entry", pointerType: "mouse"})
    expect(keyboard()).toBeNull()
    await message({type: "editor-text-entry", pointerType: "touch"})
    expect(keyboard()).not.toBeNull()
    keyboard()!.dispatchEvent(new CustomEvent("text-keyboard-native"))
    await editor.updateComplete
    expect(control).toHaveBeenCalledWith("touch-keyboard-mode", {enabled: false})
    expect(keyboard()).toBeNull()
    editor.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Show text keyboard"]')!.click()
    await editor.updateComplete
    expect(control).toHaveBeenCalledWith("touch-keyboard-mode", {enabled: true})
    expect(keyboard()).not.toBeNull()
    await message({type: selectionChangeEvent, detail: {path: [], gap: {parentPath: [], offset: 0}}})
    expect(keyboard()).toBeNull()
  })

  it("offers the text keyboard on desktop only with the preference and a text selection", async () => {
    const {editor, editorWindow} = await mountEditor()
    const host = editor as any
    const keyboard = () => editor.shadowRoot!.querySelector("dom-editor-text-keyboard")
    const reopen = () => editor.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Show text keyboard"]')
    const message = async (data: object) => {
      window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data}))
      await editor.updateComplete
    }
    const caret = {type: selectionChangeEvent, detail: {path: [{path: [], name: "Document"}], textKeyboard: true}}
    const click = {type: "editor-text-entry", pointerType: "mouse"}
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(true)
    vi.spyOn(host, "focusEditor").mockImplementation(() => {})
    const control = vi.spyOn(host, "postFrameControl")
    await message(caret)
    await message(click)
    expect(keyboard()).toBeNull()
    expect(reopen()).toBeNull()

    const preference = (enabled: boolean) => host.handleAppSettingsChange(new CustomEvent("app-settings-change", {
      detail: {...host.settings, alwaysShowTextKeyboard: enabled},
    }))
    preference(true)
    expect(control).toHaveBeenCalledWith("touch-keyboard-preference", {enabled: true})
    await message(caret)
    expect(reopen()).not.toBeNull()
    await message(click)
    expect(keyboard()).not.toBeNull()
    keyboard()!.dispatchEvent(new CustomEvent("text-keyboard-command", {detail: {command: "insert", text: "a"}}))
    expect(execute).toHaveBeenCalledWith({type: "textKeyboardInput", command: "insert", text: "a"})
    keyboard()!.dispatchEvent(new CustomEvent("text-keyboard-close"))
    await message(caret)
    expect(keyboard()).toBeNull()
    reopen()!.click()
    await editor.updateComplete
    expect(keyboard()).not.toBeNull()
    await message({type: selectionChangeEvent, detail: {path: [], nodeSelected: true}})
    expect(keyboard()).toBeNull()
    expect(reopen()).toBeNull()
    await message(caret)
    await message(click)
    preference(false)
    await editor.updateComplete
    expect(control).toHaveBeenCalledWith("touch-keyboard-preference", {enabled: false})
    expect(keyboard()).toBeNull()
    expect(reopen()).toBeNull()
  })

  it("shows shape input for captured graphics and routes styled keys", async () => {
    const {editor, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    vi.spyOn(editor as unknown as {focusEditor(): void}, "focusEditor").mockImplementation(() => {})
    const select = async (graphic: {active: true, capture: boolean} | null) => {
      window.dispatchEvent(new MessageEvent("message", {
        data: {type: selectionChangeEvent, detail: {
          path: [{path: [], name: "Document"}, {path: [0], name: "Graphic"}], ...(graphic ? {graphic} : {}),
        }}, source: editorWindow,
      }))
      await editor.updateComplete
    }
    await select({active: true, capture: false})
    expect(editor.shadowRoot!.querySelector("dom-editor-shape-keyboard")).toBeNull()
    await select({active: true, capture: true})
    const keyboard = editor.shadowRoot!.querySelector<ShapeKeyboard>("dom-editor-shape-keyboard")!
    expect(keyboard.closest(".document-stage")).not.toBeNull()
    const paint = {fill: "#60a5fa", stroke: "#334155", "stroke-width": "8", opacity: "0.5"}
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.dispatchEvent(new CustomEvent("shape-paint-change", {detail: {paint}, bubbles: true, composed: true}))
    await editor.updateComplete
    await keyboard.updateComplete
    expect((keyboard as unknown as {paint: object}).paint).toEqual(paint)
    expect(execute).not.toHaveBeenCalled()
    keyboard.dispatchEvent(new CustomEvent("shape-keyboard-command", {
      detail: {shape: "heart", paint}, bubbles: true, composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({type: "addGraphicShape", shape: "heart", paint})
    keyboard.dispatchEvent(new CustomEvent("shape-keyboard-close", {bubbles: true, composed: true}))
    await editor.updateComplete
    expect(keyboard.closest("section")!.hasAttribute("hidden")).toBe(true)
    editor.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Show shape keyboard"]')!.click()
    await editor.updateComplete
    expect(keyboard.closest("section")!.hasAttribute("hidden")).toBe(false)
    expect(editor.shadowRoot!.querySelector("dom-editor-shape-keyboard")).toBe(keyboard)
    await select(null)
    expect(editor.shadowRoot!.querySelector("dom-editor-shape-keyboard")).toBeNull()
    execute.mockClear()
    keyboard.dispatchEvent(new CustomEvent("shape-keyboard-command", {detail: {shape: "heart", paint}, bubbles: true, composed: true}))
    expect(execute).not.toHaveBeenCalled()
  })

  it.each(["mark:a", "mark-detail:a"])("focuses Web address after adding a link with %s", async label => {
    const {editor, editorWindow} = await mountEditor()
    vi.spyOn(editor as any, "focusEditor").mockImplementation(() => {})
    const execute = vi.spyOn(editor, "execute").mockImplementation(async () => {
      dispatchMarkState(editor, editorWindow, {canMark: true, marks: ["a"], attributes: {a: {}}, link: {
        active: true, identity: "new-link", href: "", attributes: {}, text: "Text", targets: [],
      }})
      return true
    })
    editor.shadowRoot!.querySelector("dom-editor-toolbox")!.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label}, bubbles: true, composed: true,
    }))
    await editor.updateComplete
    await Promise.resolve()
    await vi.waitFor(() => {
      const keyboard = editor.shadowRoot!.querySelector<HTMLElement>("dom-editor-link-keyboard")!
      expect(keyboard?.shadowRoot?.activeElement).toBe(keyboard?.shadowRoot?.querySelector('[aria-label="Web address"]'))
      expect(keyboard).not.toBeNull()
    })
    expect(execute).toHaveBeenCalledWith(label === "mark:a"
      ? {type: "selectLinkKind", kind: "link", toggle: true}
      : {type: "toggleMark", mark: "a"})
  })

  it.each([
    ["cross-reference", "Cross Reference", "Search cross references"],
    ["citation", "Citation", "Search citations"],
  ] as const)("opens and focuses the %s keyboard from the Link radio menu", async (kind, label, searchLabel) => {
    const {editor, editorWindow} = await mountEditor()
    const focus = vi.spyOn(HTMLElement.prototype, "focus")
    dispatchMarkState(editor, editorWindow, {canMark: true, marks: []})
    const execute = vi.spyOn(editor, "execute").mockImplementation(async action => {
      if(action.type !== "selectLinkKind") return undefined
      dispatchMarkState(editor, editorWindow, {canMark: true, marks: [], link: {
        active: true, kind, identity: "draft", href: "", attributes: {}, text: "Label", targets: [],
      }})
      return true
    })
    await editor.updateComplete
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    await ribbon.updateComplete
    const link = ribbon.shadowRoot!.querySelector<RibbonButton>(".mark-span")!
    await link.updateComplete
    link.shadowRoot!.querySelector<HTMLButtonElement>(".submenu-trigger")!.click()
    await link.updateComplete
    link.shadowRoot!.querySelector<HTMLInputElement>(`input[aria-label="Select ${label}"]`)!.click()
    expect(execute).toHaveBeenCalledWith({type: "selectLinkKind", kind, toggle: false})
    await vi.waitFor(() => {
      const keyboard = editor.shadowRoot!.querySelector<LinkKeyboard>("dom-editor-link-keyboard")!
      expect(keyboard.shadowRoot!.querySelector("h2")?.textContent).toBe(label)
      expect(focus.mock.contexts).toContain(keyboard.shadowRoot!.querySelector(`[aria-label="${searchLabel}"]`))
    })
  })

  it("removes a cross reference from its checked Link menu row and returns focus", async () => {
    const {editor, editorWindow} = await mountEditor()
    const focusEditor = vi.spyOn(editor as unknown as {focusEditor(): void}, "focusEditor").mockImplementation(() => {})
    const execute = vi.spyOn(editor, "execute").mockImplementation(async () => {
      dispatchMarkState(editor, editorWindow, {canMark: true, marks: []})
      return true
    })
    dispatchMarkState(editor, editorWindow, {canMark: true, marks: ["a"], attributes: {a: {href: "#intro"}}})
    await editor.updateComplete
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    await ribbon.updateComplete
    const link = ribbon.shadowRoot!.querySelector<RibbonButton>(".mark-span")!
    await link.updateComplete
    link.shadowRoot!.querySelector<HTMLButtonElement>(".submenu-trigger")!.click()
    await link.updateComplete
    const row = link.shadowRoot!.querySelector<HTMLElement>('[title="Remove Cross Reference"]')!
    expect(row.querySelector("input")?.checked).toBe(true)
    row.click()
    expect(execute).toHaveBeenCalledExactlyOnceWith({type: "removeLinkKind", kind: "cross-reference"})
    await vi.waitFor(() => expect(focusEditor).toHaveBeenCalled())
    expect(editor.shadowRoot!.querySelector("dom-editor-link-keyboard")).toBeNull()
  })

  it("shows, closes, reopens, and routes the link keyboard without losing the selection", async () => {
    const {editor, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const focusEditor = vi.spyOn(editor as unknown as {focusEditor(): void}, "focusEditor").mockImplementation(() => {})
    const selection = {
      active: true, identity: "link-1", href: "#intro", attributes: {href: "#intro"},
      text: "Intro", targets: [{href: "#intro", label: "Intro"}],
    }
    dispatchMarkState(editor, editorWindow, {canMark: true, marks: ["a"], attributes: {a: {href: "#intro"}}, link: selection})
    await editor.updateComplete

    const keyboard = editor.shadowRoot!.querySelector<HTMLElement>("dom-editor-link-keyboard")!
    expect(keyboard.closest(".link-keyboard-area")).not.toBeNull()
    keyboard.dispatchEvent(new CustomEvent("link-keyboard-command", {
      detail: {identity: "link-1", href: "#intro", attributes: {target: "_blank"}},
      bubbles: true, composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({
      type: "editLink", identity: "link-1", href: "#intro", attributes: {target: "_blank"},
    })

    const close = keyboard.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Close cross reference keyboard"]')!
    const pointer = new MouseEvent("pointerdown", {bubbles: true, cancelable: true, composed: true, button: 0})
    close.dispatchEvent(pointer)
    expect(pointer.defaultPrevented).toBe(true)
    close.click()
    await editor.updateComplete
    expect(keyboard.closest("section")!.hasAttribute("hidden")).toBe(true)
    const reopen = editor.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Show cross reference keyboard"]')!
    const reopenPointer = new MouseEvent("pointerdown", {bubbles: true, cancelable: true, composed: true, button: 0})
    reopen.dispatchEvent(reopenPointer)
    expect(reopenPointer.defaultPrevented).toBe(true)
    reopen.click()
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector("dom-editor-link-keyboard")).toBe(keyboard)
    expect(keyboard.closest("section")!.hasAttribute("hidden")).toBe(false)
    await vi.waitFor(() => expect(keyboard.shadowRoot!.activeElement).toBe(keyboard.shadowRoot!.querySelector('[aria-label="Search cross references"]')))
    expect(focusEditor).toHaveBeenCalled()
  })

  it("routes the Attachment control to the toggle command and returns focus after removal", async () => {
    const {editor, editorWindow} = await mountEditor()
    const focusEditor = vi.spyOn(editor as unknown as {focusEditor(): void}, "focusEditor").mockImplementation(() => {})
    const execute = vi.spyOn(editor, "execute").mockImplementation(async () => {
      dispatchMarkState(editor, editorWindow, {canMark: true, marks: []})
      return true
    })
    dispatchMarkState(editor, editorWindow, {canMark: true, marks: ["a"], attachment: {identity: "inside", media: []}})
    await editor.updateComplete
    editor.shadowRoot!.querySelector("app-ribbon")!.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label: "mark:attachment"}, bubbles: true, composed: true,
    }))
    await vi.waitFor(() => expect(focusEditor).toHaveBeenCalled())
    expect(execute).toHaveBeenCalledWith({type: "selectLinkKind", kind: "attachment", toggle: true})
    expect(editor.shadowRoot!.querySelector("dom-editor-link-keyboard")).toBeNull()
  })

  it("opens the attachment keyboard on selection and keeps its paperclip collapsed while the selection stays inside", async () => {
    const {editor, editorWindow} = await mountEditor()
    const focusEditor = vi.spyOn(editor as unknown as {focusEditor(): void}, "focusEditor").mockImplementation(() => {})
    const selectAttachment = (identity: string) =>
      dispatchMarkState(editor, editorWindow, {canMark: true, marks: ["a"], attachment: {identity, media: []}})
    selectAttachment("inside")
    await editor.updateComplete
    const keyboard = editor.shadowRoot!.querySelector<LinkKeyboard>("dom-editor-link-keyboard")!
    await keyboard.updateComplete
    const pane = keyboard.closest<HTMLElement>("section")!
    const file = keyboard.shadowRoot!.querySelector<HTMLInputElement>("#attachment-file")!
    expect(pane.hidden).toBe(false)
    expect(file.matches(":focus")).toBe(false)
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    expect(ribbon.shadowRoot!.querySelector(".mark-span")?.getAttribute("icon")).toBe("MarkLink")

    const close = keyboard.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Close attachment keyboard"]')!
    const pointer = new MouseEvent("pointerdown", {bubbles: true, cancelable: true, composed: true})
    close.dispatchEvent(pointer)
    expect(pointer.defaultPrevented).toBe(true)
    close.click()
    await editor.updateComplete
    expect(pane.hidden).toBe(true)
    selectAttachment("still-inside")
    await editor.updateComplete
    expect(pane.hidden).toBe(true)

    const reopen = editor.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Show attachment keyboard"]')!
    expect(reopen.classList.contains("math-keyboard-open")).toBe(true)
    expect(reopen.querySelector("svg.icon-tabler-paperclip")).not.toBeNull()
    reopen.click()
    await vi.waitFor(() => expect(keyboard.shadowRoot!.activeElement).toBe(file))
    expect(pane.hidden).toBe(false)
    expect(focusEditor).toHaveBeenCalled()

    file.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, composed: true}))
    await editor.updateComplete
    expect(pane.hidden).toBe(true)
    dispatchMarkState(editor, editorWindow, {canMark: true, marks: []})
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector("dom-editor-link-keyboard")).toBeNull()
    selectAttachment("reentered")
    await vi.waitFor(() => expect(editor.shadowRoot!.querySelector<HTMLElement>(".link-keyboard-area")?.hidden).toBe(false))
  })

  it.each(["Reference could not be saved", "Target view is unavailable"])(
    "surfaces link keyboard reference/view errors: %s", async message => {
      const {editor, editorWindow} = await mountEditor()
      vi.spyOn(editor, "execute").mockRejectedValue(new Error(message))
      const selection = {
        active: true, identity: "link-1", href: "#intro", attributes: {href: "#intro"},
        text: "Intro", targets: [{href: "#intro", label: "Intro"}],
      }
      dispatchMarkState(editor, editorWindow, {canMark: true, marks: ["a"], attributes: {a: {href: "#intro"}}, link: selection})
      await editor.updateComplete
      const keyboard = editor.shadowRoot!.querySelector<HTMLElement>("dom-editor-link-keyboard")!
      keyboard.dispatchEvent(new CustomEvent("link-keyboard-command", {
        detail: {identity: "link-1", href: "#intro", attributes: {"data-reference": JSON.stringify({title: "Intro"})}},
        bubbles: true, composed: true,
      }))
      await Promise.resolve()
      await Promise.resolve()
      await editor.updateComplete
      expect(keyboard.shadowRoot!.querySelector('[role="alert"]')?.textContent).toBe(message)
    },
  )

  it.each(["previewActive", "liveSessionActive"] as const)(
    "ignores link keyboard commands while %s", async mode => {
      const {editor, editorWindow} = await mountEditor()
      const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
      const selection = {
        active: true, identity: "link-1", href: "#intro", attributes: {href: "#intro"},
        text: "Intro", targets: [{href: "#intro", label: "Intro"}],
      }
      dispatchMarkState(editor, editorWindow, {canMark: true, marks: ["a"], attributes: {a: {href: "#intro"}}, link: selection})
      await editor.updateComplete
      const keyboard = editor.shadowRoot!.querySelector<HTMLElement>("dom-editor-link-keyboard")!
      Object.assign(editor, {[mode]: true})
      keyboard.dispatchEvent(new CustomEvent("link-keyboard-command", {
        detail: {identity: "link-1", href: "https://example.com", attributes: {}}, bubbles: true, composed: true,
      }))
      expect(execute).not.toHaveBeenCalled()
      await editor.updateComplete
    },
  )

  it("retires the link keyboard on a newer node selection or link-free mark state", async () => {
    const {editor, editorWindow} = await mountEditor()
    const selection = {
      active: true, identity: "link-1", href: "#intro", attributes: {href: "#intro"},
      text: "Intro", targets: [{href: "#intro", label: "Intro"}],
    }
    dispatchMarkState(editor, editorWindow, {canMark: true, marks: ["a"], attributes: {a: {href: "#intro"}}, link: selection})
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector("dom-editor-link-keyboard")).not.toBeNull()

    window.dispatchEvent(new MessageEvent("message", {
      data: {type: selectionChangeEvent, detail: {
        path: [{path: [], name: "Document"}, {path: [0], name: "Paragraph"}], nodeSelected: true,
      }, bridgeNonce: (editor as any).bridgeNonce},
      source: editorWindow,
      origin: window.location.origin,
    }))
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector("dom-editor-link-keyboard")).toBeNull()

    dispatchMarkState(editor, editorWindow, {canMark: true, marks: ["a"], attributes: {a: {href: "#intro"}}, link: selection})
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector("dom-editor-link-keyboard")).not.toBeNull()
    dispatchMarkState(editor, editorWindow, {canMark: true, marks: [], attributes: {}})
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector("dom-editor-link-keyboard")).toBeNull()
  })

  it("shows formula input in the document column without a Formula toolbox", async () => {
    const {editor, editorWindow} = await mountEditor()
    expect(editor.shadowRoot!.querySelector("dom-editor-math-keyboard")).toBeNull()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    // Selection comes from the mocked bridge; focusing the empty test frame
    // must not replace it with that frame's unrelated native selection.
    const focusEditor = vi.spyOn(editor as unknown as {focusEditor(): void}, "focusEditor").mockImplementation(() => {})
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    const math = {active: true as const, display: "inline" as const}
    window.dispatchEvent(new MessageEvent("message", {
      data: {type: selectionChangeEvent, detail: {
        path: [{path: [], name: "Document"}, {path: [0], name: "Formula"}], math, inserted: true,
      }}, source: editorWindow,
    }))
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.math).toEqual(math)
    expect(toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Formula"]')).toBeNull()
    const keyboard = editor.shadowRoot!.querySelector<HTMLElement>("dom-editor-math-keyboard")!
    expect(keyboard.closest(".math-keyboard-area")).not.toBeNull()
    expect(keyboard.closest(".document-stage")).not.toBeNull()
    keyboard.dispatchEvent(new CustomEvent("math-keyboard-command", {
      detail: {command: "structure:frac"}, bubbles: true, composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({type: "editMath", command: "keyboard:structure:frac"})
    keyboard.dispatchEvent(new CustomEvent("math-keyboard-close", {bubbles: true, composed: true}))
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector("dom-editor-math-keyboard")).toBeNull()
    editor.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Show formula keyboard"]')!.click()
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector("dom-editor-math-keyboard")).not.toBeNull()
    expect(focusEditor).toHaveBeenCalled()
  })

  it("cycles formula tabs from trusted frame messages and host Tab keys only while captured", async () => {
    const {editor, editorWindow} = await mountEditor()
    const select = async (capture: boolean) => {
      window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: {
        type: selectionChangeEvent, detail: {path: [], math: {active: true, display: "block"}, capture},
      }}))
      await editor.updateComplete
    }
    await select(true)
    const keyboard = editor.shadowRoot!.querySelector<MathKeyboard>("dom-editor-math-keyboard")!
    await keyboard.updateComplete
    const relay = (backward: boolean, source: Window = editorWindow!) => window.dispatchEvent(new MessageEvent("message", {
      source, data: {type: mathKeyboardTabEvent, detail: {backward}},
    }))
    relay(false, window)
    expect(keyboard.activeLayout).toBe("numbers")
    relay(false)
    await keyboard.updateComplete
    expect(keyboard.activeLayout).toBe("operators")
    const tab = new KeyboardEvent("keydown", {key: "Tab", code: "Tab", shiftKey: true, bubbles: true, cancelable: true})
    document.body.dispatchEvent(tab)
    await keyboard.updateComplete
    expect(tab.defaultPrevented).toBe(true)
    expect(keyboard.activeLayout).toBe("numbers")
    const input = document.createElement("input")
    editor.shadowRoot!.append(input)
    const fieldTab = new KeyboardEvent("keydown", {key: "Tab", code: "Tab", bubbles: true, composed: true, cancelable: true})
    input.dispatchEvent(fieldTab)
    expect(fieldTab.defaultPrevented).toBe(false)
    expect(keyboard.activeLayout).toBe("numbers")
    await select(false)
    relay(false)
    expect(keyboard.activeLayout).toBe("numbers")
    const uncaptured = new KeyboardEvent("keydown", {key: "Tab", code: "Tab", bubbles: true, cancelable: true})
    document.body.dispatchEvent(uncaptured)
    expect(uncaptured.defaultPrevented).toBe(false)
  })

  it("shows the block formula keyboard only during capture selection", async () => {
    const {editor, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    vi.spyOn(editor as unknown as {focusEditor(): void}, "focusEditor").mockImplementation(() => {})
    const select = async (capture: boolean) => {
      window.dispatchEvent(new MessageEvent("message", {
        data: {type: selectionChangeEvent, detail: {
          path: [{path: [], name: "Document"}, {path: [0], name: "Formula"}],
          math: {active: true, display: "block"}, nodeSelected: true, capture,
        }}, source: editorWindow,
      }))
      await editor.updateComplete
    }
    await select(false)
    expect(editor.shadowRoot!.querySelector("dom-editor-math-keyboard")).toBeNull()
    expect(editor.shadowRoot!.querySelector('[aria-label="Show formula keyboard"]')).toBeNull()
    await select(true)
    const keyboard = editor.shadowRoot!.querySelector<HTMLElement>("dom-editor-math-keyboard")!
    expect(keyboard).not.toBeNull()
    keyboard.dispatchEvent(new CustomEvent("math-keyboard-close", {bubbles: true, composed: true}))
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector('[aria-label="Show formula keyboard"]')).not.toBeNull()
    await select(false)
    expect(editor.shadowRoot!.querySelector("dom-editor-math-keyboard")).toBeNull()
    expect(editor.shadowRoot!.querySelector('[aria-label="Show formula keyboard"]')).toBeNull()
    keyboard.dispatchEvent(new CustomEvent("math-keyboard-command", {
      detail: {command: "text:x"}, bubbles: true, composed: true,
    }))
    expect(execute).not.toHaveBeenCalled()
    await select(true)
    editor.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Show formula keyboard"]')!.click()
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector("dom-editor-math-keyboard")).not.toBeNull()
  })

  it("allows ribbon inputs to receive pointer focus", async () => {
    const {editor} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    const root = ribbon.shadowRoot!.querySelector(".ribbon")!
    const input = document.createElement("input")
    root.append(input)
    const event = new MouseEvent("pointerdown", {bubbles: true, cancelable: true, composed: true, button: 0})

    expect(input.dispatchEvent(event)).toBe(true)
    expect(event.defaultPrevented).toBe(false)
  })

  it("restores the editor selection after a ribbon input loses focus", async () => {
    const {editor, iframe} = await mountEditor()
    const frameDocument = iframe.contentDocument!
    frameDocument.body.innerHTML = "<p>hello</p>"
    const text = frameDocument.querySelector("p")!.firstChild!
    const selection = frameDocument.getSelection()!
    selection.setBaseAndExtent(text, 1, text, 4)
    iframe.focus()
    iframe.dispatchEvent(new Event("blur"))

    const focus = vi.spyOn(iframe, "focus")
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    const root = ribbon.shadowRoot!.querySelector(".ribbon")!
    const input = document.createElement("input")
    root.append(input)

    input.dispatchEvent(new MouseEvent("pointerdown", {bubbles: true, cancelable: true, composed: true, button: 0}))
    input.dispatchEvent(new FocusEvent("focusin", {bubbles: true, composed: true}))
    input.dispatchEvent(new FocusEvent("focusout", {bubbles: true, composed: true, relatedTarget: null}))
    await Promise.resolve()

    expect(focus).toHaveBeenCalledWith({preventScroll: true})
    expect(selection.anchorNode).toBe(text)
    expect(selection.anchorOffset).toBe(1)
    expect(selection.focusNode).toBe(text)
    expect(selection.focusOffset).toBe(4)
  })

  it("restores iframe focus after a ribbon command", async () => {
    const {editor, iframe} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const focus = vi.spyOn(iframe, "focus")
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    const paragraph = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-drawer[label="Elements"] ribbon-button[label="Paragraph"]')!
    await paragraph.updateComplete
    paragraph.shadowRoot!.querySelector("button")!.click()
    await execute.mock.results[0].value

    expect(focus).toHaveBeenCalledWith({preventScroll: true})
  })

  it("uses one Heading ribbon button with a submenu for the other heading levels", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    const heading = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-drawer[label="Elements"] ribbon-button[label="Heading"]')!
    expect(ribbon.shadowRoot!.querySelector('ribbon-drawer[label="Elements"] ribbon-button[label="Heading 2"]')).toBeNull()
    await heading.updateComplete

    heading.shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="Heading"]')!.click()
    expect(execute).toHaveBeenCalledWith({type: "insertElement", tag: "h1"})

    heading.shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="Show more Heading options"]')!.click()
    await heading.updateComplete
    const submenu = heading.shadowRoot!.querySelector("ribbon-menu")!
    await submenu.updateComplete
    submenu.shadowRoot!.querySelector<HTMLButtonElement>('button[title="Heading 3"]')!.click()

    expect(execute).toHaveBeenLastCalledWith({type: "insertElement", tag: "h3"})

    submenu.shadowRoot!.querySelector<HTMLButtonElement>('button[title="Divider"]')!.click()
    expect(execute).toHaveBeenLastCalledWith({type: "insertElement", tag: "hr"})
  })

  it("removes Section actions and leaves the existing ribbon drawer set", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    for(const label of ["toggle-section", "section-add", "section-remove", "element:section"]) {
      ribbon.dispatchEvent(new CustomEvent("ribbon-button-click", {detail: {label}, bubbles: true, composed: true}))
    }
    expect(execute).not.toHaveBeenCalled()

    ribbon.activeMenu = "Edit"
    await ribbon.updateComplete
    expect(ribbon.shadowRoot!.querySelector('ribbon-drawer:is([label="Section"], [label="Quote"], [label="Figure"])')).toBeNull()
  })

  it("does not offer HTML insertion", async () => {
    const {editor} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    expect(ribbon.shadowRoot!.querySelector('ribbon-button[label="HTML"]')).toBeNull()
  })

  it("does not offer dialog insertion in the Details button", async () => {
    const {editor} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    const details = ribbon.shadowRoot!.querySelector<RibbonButton>(
      'ribbon-drawer[label="Elements"] ribbon-button[label="Details"]',
    )!
    await details.updateComplete
    expect(details.submenu).toEqual([])
    expect(details.shadowRoot!.querySelector(".submenu-trigger")).toBeNull()
  })

  it("keeps Paragraph insertion without a Preformatted Text submenu", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    const paragraph = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-drawer[label="Elements"] ribbon-button[label="Paragraph"]')!
    await paragraph.updateComplete
    expect(paragraph.submenu).toEqual([])
    expect(paragraph.shadowRoot!.querySelector('button[aria-label="Show more Paragraph options"]')).toBeNull()
    expect(ribbon.shadowRoot!.querySelector('ribbon-button[label="Preformatted Text"]')).toBeNull()
    paragraph.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.click()

    expect(execute).toHaveBeenCalledWith({type: "insertElement", tag: "p"})
  })

  it("closes expanded ribbon-button menus when the editor receives focus", async () => {
    const {editor, iframe} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    const heading = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-drawer[label="Elements"] ribbon-button[label="Heading"]')!
    await heading.updateComplete
    heading.shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="Show more Heading options"]')!.click()
    await heading.updateComplete

    const submenu = heading.shadowRoot!.querySelector("ribbon-menu")!
    expect(submenu.hidden).toBe(false)
    iframe.contentDocument!.dispatchEvent(new Event("focusin", {bubbles: true}))
    await heading.updateComplete

    expect(submenu.hidden).toBe(true)
  })

  it.each(["same-origin", "isolated"])("closes ribbon dropdowns on document typing in a %s frame without consuming input", async mode => {
    const {editor, iframe, editorWindow} = await mountEditor()
    const doc = iframe.contentDocument!
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const heading = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Heading"]')!
    await heading.updateComplete
    const toggle = heading.shadowRoot!.querySelector<HTMLButtonElement>(".submenu-trigger")!
    const submenu = heading.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    if(mode === "isolated") (editor as any).editorOpaque = true
    try {
      for(const inputType of ["insertText", "insertCompositionText"]) {
        toggle.click()
        await heading.updateComplete
        expect(submenu.hidden).toBe(false)
        if(mode === "same-origin") {
          const input = new InputEvent("beforeinput", {inputType, data: "a", isComposing: inputType === "insertCompositionText",
            bubbles: true, composed: true, cancelable: true})
          doc.body.dispatchEvent(input)
          expect(input.defaultPrevented).toBe(false)
        }
        else {
          // Unauthenticated messages cannot dismiss editor UI.
          window.dispatchEvent(new MessageEvent("message", {data: {type: "editor-frame-beforeinput"}}))
          await heading.updateComplete
          expect(submenu.hidden).toBe(false)
          window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: {type: "editor-frame-beforeinput"}}))
        }
        await heading.updateComplete
        expect(submenu.hidden).toBe(true)
      }
    }
    finally { (editor as any).editorOpaque = false }
  })

  it("keeps dropdowns open while typing in ribbon, appendix, form, and widget fields", async () => {
    const {editor, iframe} = await mountEditor()
    const doc = iframe.contentDocument!
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const heading = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Heading"]')!
    await heading.updateComplete
    const appendix = doc.body.attachShadow({mode: "open"})
    appendix.append(doc.createElement("slot"))
    const appendixInput = doc.createElement("input")
    appendix.append(appendixInput)
    const widget = doc.createElement("demo-widget")
    doc.body.append(widget)
    const widgetInput = doc.createElement("input")
    widget.attachShadow({mode: "open"}).append(widgetInput)
    const formInput = doc.createElement("input")
    doc.body.append(formInput)
    const ribbonInput = document.createElement("input")
    ribbon.shadowRoot!.append(ribbonInput)
    heading.shadowRoot!.querySelector<HTMLButtonElement>(".submenu-trigger")!.click()
    await heading.updateComplete
    const submenu = heading.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    for(const input of [appendixInput, widgetInput, formInput, ribbonInput]) {
      input.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertText", data: "a", bubbles: true, composed: true}))
      await heading.updateComplete
      expect(submenu.hidden).toBe(false)
    }
    editor.remove()
    const dismiss = vi.spyOn(editor as any, "dismissEditorMenus")
    doc.body.dispatchEvent(new InputEvent("beforeinput", {bubbles: true, composed: true}))
    expect(dismiss).not.toHaveBeenCalled()
  })

  it.each(["same-origin", "isolated"])("preserves focus in appendix URL controls in a %s frame", async mode => {
    const {editor, iframe, editorWindow} = await mountEditor()
    const doc = iframe.contentDocument!
    doc.body.innerHTML = '<picture><img></picture><svg xmlns="http://www.w3.org/2000/svg"><image width="320" height="240"/></svg>'
    const appendix = doc.body.attachShadow({mode: "open"})
    appendix.append(doc.createElement("slot"))
    const placeholder = doc.createElement("div")
    appendix.append(placeholder)
    const root = placeholder.attachShadow({mode: "open"})
    const input = doc.createElement("input")
    input.type = "url"
    root.append(input)
    const focus = vi.spyOn(editor as any, "focusEditor").mockImplementation(() => {})
    const dismiss = vi.spyOn(editor as any, "dismissEditorMenus")
    input.focus()
    if(mode === "same-origin") {
      input.dispatchEvent(new MouseEvent("pointerdown", {bubbles: true, composed: true, button: 0}))
    }
    else {
      ;(editor as any).editorOpaque = true
      window.dispatchEvent(new MessageEvent("message", {source: editorWindow,
        data: {type: "editor-frame-pointerdown", appendix: true, targetPath: null}}))
    }
    expect(focus).not.toHaveBeenCalled()
    expect(dismiss).not.toHaveBeenCalled()
    expect(root.activeElement).toBe(input)
    // Authored document clicks must still activate normal editing focus.
    if(mode === "same-origin") doc.querySelector("picture")!.dispatchEvent(new MouseEvent("pointerdown", {bubbles: true, composed: true, button: 0}))
    else window.dispatchEvent(new MessageEvent("message", {source: editorWindow,
      data: {type: "editor-frame-pointerdown", appendix: false, targetPath: [0]}}))
    expect(focus).toHaveBeenCalledOnce()
    ;(editor as any).editorOpaque = false
  })

  it.each(["same-origin", "isolated"])("closes the AI model picker on pointer input in a %s frame", async mode => {
    const {editor, iframe, editorWindow} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const store = (ribbon as unknown as {aiProviderStore: AIProviderStore}).aiProviderStore
    const provider = store.upsert({...createAIProvider("ollama"), models: ["test-model"]})
    const doc = iframe.contentDocument!
    const input = doc.createElement("input")
    doc.body.append(input)
    const host = editor as unknown as {editorOpaque: boolean, bridgeNonce: string}
    try {
      ribbon.aiChatOpen = true
      await vi.waitFor(() => expect(ribbon.aiToolboxTarget?.querySelector(".ai-model-menu")).toBeTruthy())
      const picker = ribbon.aiToolboxTarget!.querySelector<HTMLButtonElement>(".ai-model-trigger")!
      const menu = ribbon.aiToolboxTarget!.querySelector<RibbonMenu>(".ai-model-menu")!
      for(const target of [doc.body, input]) {
        picker.click()
        await menu.updateComplete
        menu.shadowRoot!.querySelector<HTMLButtonElement>(".submenu-toggle")!.click()
        await menu.updateComplete
        expect(menu.shadowRoot!.querySelector(".submenu")).toBeTruthy()
        if(mode === "isolated") {
          host.editorOpaque = true
          window.dispatchEvent(new MessageEvent("message", {source: editorWindow,
            data: {type: "editor-frame-pointerdown", bridgeNonce: host.bridgeNonce, formControl: target === input}}))
          host.editorOpaque = false
        }
        else target.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true}))
        await menu.updateComplete
        expect(picker.getAttribute("aria-expanded")).toBe("false")
        expect(menu.hidden).toBe(true)
        expect(menu.shadowRoot!.querySelector(".submenu")).toBeNull()
        expect(ribbon.aiChatOpen).toBe(true)
      }
    }
    finally {
      host.editorOpaque = false
      store.remove(provider.id)
    }
  })

  it.each(["canvas", "slides"])("dismisses transient menus before %s claims the pointer, preserving toolbox panes", async mode => {
    const {editor, iframe, editorWindow} = await mountEditor()
    vi.spyOn(editor as any, "focusEditor").mockImplementation(() => {})
    const doc = iframe.contentDocument!
    doc.body.className = `ww-${mode}`
    doc.body.innerHTML = '<section><p>Content</p></section>'
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    ;(editor as any).dialogSelection = {attributes: {}, initiallyOpen: false, closedBy: "", openerCount: 0, closeControlCount: 0, hasDialogForm: false}
    await editor.updateComplete
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    const heading = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Heading"]')!
    const attributes = toolbox.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Attributes"]')!
    await heading.updateComplete
    await attributes.updateComplete
    // Opening the second menu by keyboard keeps both menus present.
    heading.shadowRoot!.querySelector<HTMLButtonElement>('.submenu-trigger')!.click()
    attributes.shadowRoot!.querySelector<HTMLButtonElement>('.submenu-trigger')!.click()
    await heading.updateComplete
    await attributes.updateComplete
    const headingMenu = heading.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    expect(headingMenu.hidden).toBe(false)
    expect(attributes.shadowRoot!.querySelector('.submenu-trigger')!.getAttribute("aria-expanded")).toBe("true")
    const claimed = vi.fn((event: Event) => event.stopImmediatePropagation())
    doc.addEventListener("pointerdown", claimed, true)
    try {
      doc.querySelector("p")!.dispatchEvent(new MouseEvent("pointerdown", {bubbles: true, composed: true, button: 0}))
      await heading.updateComplete
      await attributes.updateComplete
      expect(claimed).toHaveBeenCalledOnce()
      expect(headingMenu.hidden).toBe(true)
      expect(attributes.shadowRoot!.querySelector('.submenu-trigger')!.getAttribute("aria-expanded")).toBe("false")
      expect(toolbox.activeTool).toBe("Edit")
      // The same dismissal applies to authenticated cross-origin relays.
      ;(editor as any).editorOpaque = true
      heading.shadowRoot!.querySelector<HTMLButtonElement>('.submenu-trigger')!.click()
      await heading.updateComplete
      window.dispatchEvent(new MessageEvent("message", {source: editorWindow,
        data: {type: "editor-frame-pointerdown", widgetShadow: true, targetPath: [0, 0]}}))
      await heading.updateComplete
      expect(headingMenu.hidden).toBe(false)
      window.dispatchEvent(new MessageEvent("message", {source: editorWindow,
        data: {type: "editor-frame-pointerdown", targetPath: [0, 0]}}))
      await heading.updateComplete
      expect(headingMenu.hidden).toBe(true)
    }
    finally {
      ;(editor as any).editorOpaque = false
      doc.removeEventListener("pointerdown", claimed, true)
    }
  })

  it("does not expose Insert as a collapsed ribbon menu", async () => {
    const {editor} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    ribbon.expanded = false
    await ribbon.updateComplete

    expect(ribbon.shadowRoot!.querySelector('ribbon-tab[label="Insert"]')).toBeNull()
    expect(ribbon.shadowRoot!.querySelector("ribbon-menu")?.hidden).toBe(true)
  })
})
