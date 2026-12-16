// @vitest-environment happy-dom
import * as Y from "yjs"
import {SharedDOMDoc} from "../domdoc"
import {authoredLayoutSnapshot} from "../utility"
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

describe("DomEditor.execute() (part 3)", () => {
  it.each([
    ["canvas", '<p style="position: absolute; left: 0px; top: 0px; width: 320px;"><br></p>'],
    ["slides", '<div class="ww-slides-viewport"><section class="ww-slide" tabindex="-1"><h1></h1><p><br></p></section></div>'],
    ["board", '<section class="ww-board-column"><h2></h2><article class="ww-board-card"><p><br></p></article></section>'],
  ])("restores Layouts when %s content returns to empty layout placeholders", async (mode, html) => {
    const {editor, iframe} = await mountEditor()
    await vi.waitFor(() => expect((editor as any).dirtyTrackingReady).toBe(true))
    const body = iframe.contentDocument!.body
    body.className = `ww-${mode}`
    body.innerHTML = "<p>Content</p>"
    await vi.waitFor(() => expect((editor as any).documentLayoutsDismissed).toBe(true))
    body.innerHTML = html
    await vi.waitFor(() => expect((editor as any).documentLayoutsDismissed).toBe(false))
    expect(body.innerHTML).toBe(html)
    expect((editor as any).fileDirty).toBe(true)
  })

  it.each([false, true])("keeps the initial layout clean and the pane open across repeated layout switches (isolated frame: %s)", async isolated => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    await vi.waitFor(() => expect(host.dirtyTrackingReady).toBe(true))
    const doc = iframe.contentDocument!
    doc.documentElement.id = "ww9b905a62-994a-43a6-b8a4-eae2d166b55c"
    host.freshDocumentLayoutSnapshot = null
    const snapshot = () => {
      if(isolated) window.dispatchEvent(new MessageEvent("message", {source: iframe.contentWindow,
        data: frameUpdate(host, doc)}))
    }
    if(isolated) {
      host.editorOpaque = true
      vi.spyOn(host, "isEditorMessage").mockReturnValue(true)
      vi.spyOn(host, "requestFrameControl").mockImplementation(async () => {
        window.dispatchEvent(new MessageEvent("message", {source: iframe.contentWindow, data: frameUpdate(host, doc)}))
        return {html: doc.documentElement.outerHTML}
      })
    }
    vi.spyOn(editor, "execute").mockImplementation(async action => {
      if(action.type !== "setDocumentLayout") return undefined
      doc.body.className = action.mode === "document" ? "" : `ww-${action.mode}`
      doc.body.innerHTML = action.mode === "slides" ? '<div class="ww-slides-viewport"><section class="ww-slide" tabindex="-1"><h1 style="position: absolute; left: var(--ww-page-gutter, 1.25rem); width: calc(100% - 2 * var(--ww-page-gutter, 1.25rem)); top: 1.25rem; height: 20%;"></h1><p style="position: absolute; left: var(--ww-page-gutter, 1.25rem); width: calc(100% - 2 * var(--ww-page-gutter, 1.25rem)); top: calc(20% + 2.5rem); height: calc(80% - 3.75rem);"></p></section></div>' : action.mode === "board" ? '<section class="ww-board-column"><h2></h2><article class="ww-board-card"><p></p></article></section>' : "<p></p>"
      host.documentLayout = {...host.documentLayout, mode: action.mode}
      return true
    })
    for(const mode of ["canvas", "slides", "board", "slides", "board", "document", "board", "canvas"]) {
      editor.shadowRoot!.querySelector<HTMLButtonElement>(`.document-layouts-bar [data-mode="${mode}"]`)!.click()
      await vi.waitFor(() => expect(host.documentLayoutConversionCount).toBe(0))
      snapshot()
      expect(host.documentLayoutError).toBe("")
      expect(host.isFreshDocumentUnchanged()).toBe(true)
      expect(host.fileDirty).toBe(false)
      expect(host.documentLayoutsDismissed).toBe(false)
      doc.querySelector("p")!.innerHTML = "<br>"
      doc.body.classList.add("◆empty-selected")
      snapshot()
      await new Promise(resolve => setTimeout(resolve, 0))
      await editor.updateComplete
      expect(editor.shadowRoot!.querySelector(".document-layouts-panel:not([inert])")).not.toBeNull()
      expect(host.fileDirty).toBe(false)
    }
    doc.querySelector("p")!.textContent = "An authored edit"
    snapshot()
    await vi.waitFor(() => expect(host.documentLayoutsDismissed).toBe(true))
    expect(host.fileDirty).toBe(true)
  })

  it.each([false, true])("treats a widget starter as the clean document until an edit (isolated frame: %s)", async isolated => {
    const [widget, snippet] = demoPackage.members
    const starter = "<webwriter-demo><p>Starter content</p></webwriter-demo>"
    const {editor, iframe} = await mountEditor(editor => {
      Object.assign(editor, {installedPackages: [{...demoPackage, members: [
        {...widget, editingConfig: {derivedAttributes: ["preview"], layout: {}}},
        {...snippet, editingConfig: {layout: {host: widget.tagName, variant: "starter"}}},
      ]}]})
    })
    const host = editor as any
    await vi.waitFor(() => expect(host.dirtyTrackingReady).toBe(true))
    const doc = iframe.contentDocument!
    vi.spyOn(host.packageRegistry, "fetchSnippet").mockResolvedValue(starter)
    const frameSnapshot = () => authoredLayoutSnapshot(doc, host.isInstalledWidget, host.derivedWidgetAttributes)
    const sync = () => {
      if(isolated) window.dispatchEvent(new MessageEvent("message", {source: iframe.contentWindow, data: frameUpdate(host, doc)}))
    }
    if(isolated) {
      host.editorOpaque = true
      vi.spyOn(host, "isEditorMessage").mockReturnValue(true)
      vi.spyOn(host, "requestFrameControl").mockImplementation(async () => {
        sync()
        return {html: frameSnapshot()}
      })
      sync()
    }
    host.documentLayout = {...host.documentLayout, canStartWidgetLayout: true}
    const execute = vi.spyOn(editor, "execute").mockImplementation(async action => {
      if(action.type !== "setWidgetLayout" || !action.target) return false
      expect(action.initialSnapshot === frameSnapshot()).toBe(true)
      doc.body.innerHTML = action.target.html
      doc.body.firstElementChild!.setAttribute("role", "document")
      host.documentLayout = {...host.documentLayout, widgetHost: widget.tagName,
        widgetVariant: action.target.variant, canStartWidgetLayout: false}
      sync()
      return frameSnapshot()
    })
    await editor.updateComplete
    const button = (id: string) => editor.shadowRoot!.querySelector<HTMLButtonElement>(`.document-layouts-bar [data-layout-member="${id}"]`)!
    for(const [index, member] of [snippet, widget, snippet].entries()) {
      expect(button(member.id).disabled).toBe(false)
      button(member.id).click()
      await vi.waitFor(() => {
        expect(execute.mock.calls.filter(([action]) => action.type === "setWidgetLayout")).toHaveLength(index + 1)
        expect(host.documentLayoutConversionCount).toBe(0)
      })
      expect(host.documentLayoutError).toBe("")
      expect(host.fileDirty).toBe(false)
      expect(host.documentLayoutsDismissed).toBe(false)
    }
    doc.body.firstElementChild!.setAttribute("preview", "refreshed")
    sync()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(host.isFreshDocumentUnchanged()).toBe(true)
    doc.querySelector("p")!.textContent = "My edit"
    sync()
    await vi.waitFor(() => expect(host.fileDirty).toBe(true))
    expect(host.documentLayoutsDismissed).toBe(true)
    expect(host.layoutPickerState.canStartWidgetLayout).toBe(false)
    doc.querySelector("p")!.textContent = "Starter content"
    sync()
    await vi.waitFor(() => expect(host.fileDirty).toBe(false))
    expect(host.layoutPickerState.canStartWidgetLayout).toBe(true)
  })

  it.each([false, true])("keeps an empty canvas clean and Layouts open with or without a paragraph (isolated frame: %s)", async isolated => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    await vi.waitFor(() => expect(host.dirtyTrackingReady).toBe(true))
    const doc = iframe.contentDocument!
    const snapshot = () => {
      if(isolated) window.dispatchEvent(new MessageEvent("message", {source: iframe.contentWindow,
        data: frameUpdate(host, doc)}))
    }
    if(isolated) {
      host.editorOpaque = true
      vi.spyOn(host, "isEditorMessage").mockReturnValue(true)
      vi.spyOn(host, "requestFrameControl").mockImplementation(async () => {
        window.dispatchEvent(new MessageEvent("message", {source: iframe.contentWindow, data: frameUpdate(host, doc)}))
        return {html: doc.documentElement.outerHTML}
      })
    }
    vi.spyOn(editor, "execute").mockImplementation(async action => {
      if(action.type !== "setDocumentLayout") return undefined
      doc.body.className = "ww-canvas"
      doc.body.innerHTML = '<p style="position: absolute; left: 0px; top: 0px; width: 320px;"></p>'
      host.documentLayout = {...host.documentLayout, mode: "canvas"}
      return true
    })
    editor.shadowRoot!.querySelector<HTMLButtonElement>('.document-layouts-bar [data-mode="canvas"]')!.click()
    await vi.waitFor(() => expect(host.documentLayoutConversionCount).toBe(0))
    snapshot()
    const initial = host.authoredDocumentSnapshot()
    for(const html of ["", "<p></p>", '<p class="◆ ◆empty-selected"><br></p>',
      '<p style="position: absolute; left: 40px; top: 80px; width: 320px;"></p>', ""]) {
      doc.body.innerHTML = html
      snapshot()
      await new Promise(resolve => setTimeout(resolve, 0))
      await editor.updateComplete
      expect(host.authoredDocumentSnapshot()).toBe(initial)
      expect(host.isFreshDocumentUnchanged()).toBe(true)
      expect(host.fileDirty).toBe(false)
      expect(editor.shadowRoot!.querySelector(".document-layouts-panel:not([inert])")).not.toBeNull()
      expect(doc.body.innerHTML).toBe(html)
    }
    for(const html of ['<p style="color: red"></p>', '<p id="anchor"></p>', '<p><br class="authored"></p>', '<!--keep-->',
      '<custom-card></custom-card>', '<p>Content</p>']) {
      doc.body.innerHTML = html
      snapshot()
      await vi.waitFor(() => expect(host.fileDirty).toBe(true))
      expect(host.isFreshDocumentUnchanged()).toBe(false)
      expect(host.documentLayoutsDismissed).toBe(true)
    }
  })

  it.each([false, true])("keeps concurrent authored edits dirty during layout conversion (isolated frame: %s)", async isolated => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    await vi.waitFor(() => expect(host.dirtyTrackingReady).toBe(true))
    let complete!: (result: boolean) => void
    vi.spyOn(editor, "execute").mockImplementation(() => new Promise(resolve => {complete = resolve}))
    if(isolated) {
      host.editorOpaque = true
      vi.spyOn(host, "requestFrameControl").mockImplementation(async () => ({html: iframe.contentDocument!.documentElement.outerHTML}))
    }
    editor.shadowRoot!.querySelector<HTMLButtonElement>('.document-layouts-bar [data-mode="canvas"]')!.click()
    iframe.contentDocument!.body.classList.add("ww-canvas")
    iframe.contentDocument!.body.innerHTML = "<p>Typed while converting</p>"
    await new Promise(resolve => setTimeout(resolve, 0))
    complete(true)
    await vi.waitFor(() => expect(host.documentLayoutConversionCount).toBe(0))
    expect(host.fileDirty).toBe(true)
    expect(host.isFreshDocumentUnchanged()).toBe(false)
    expect(host.documentLayoutsDismissed).toBe(true)
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(false))
    expect(host.confirmDocumentSwitch()).toBeNull()
  })

  it("keeps Layouts visible for conversion mutations, then hides it on the next edit", async () => {
    const {editor, iframe} = await mountEditor()
    await vi.waitFor(() => expect((editor as any).dirtyTrackingReady).toBe(true))
    let complete!: (result: boolean) => void
    vi.spyOn(editor, "execute").mockImplementation(() => new Promise(resolve => { complete = resolve }))
    editor.shadowRoot!.querySelector<HTMLButtonElement>('.document-layouts-bar [data-mode="canvas"]')!.click()
    iframe.contentDocument!.body.classList.add("ww-canvas")
    iframe.contentDocument!.body.innerHTML = '<p style="position:absolute"></p>'
    await new Promise(resolve => setTimeout(resolve, 0))
    complete(true)
    await vi.waitFor(() => expect((editor as any).documentLayoutConversionCount).toBe(0))
    expect(editor.shadowRoot!.querySelector(".document-layouts-panel:not([inert]) .document-layouts-bar")).not.toBeNull()
    iframe.contentDocument!.body.firstElementChild!.textContent = "Edit"
    await vi.waitFor(() => expect(editor.shadowRoot!.querySelector(".document-layouts-panel:not([inert]) .document-layouts-bar")).toBeNull())
  })

  it("hides Layouts when formatting empty content", async () => {
    const {editor, iframe} = await mountEditor()
    await vi.waitFor(() => expect((editor as any).dirtyTrackingReady).toBe(true))
    const paragraph = iframe.contentDocument!.createElement("p")
    iframe.contentDocument!.body.append(paragraph)
    paragraph.style.color = "red"
    await vi.waitFor(() => expect(editor.shadowRoot!.querySelector(".document-layouts-panel:not([inert]) .document-layouts-bar")).toBeNull())
  })

  it("dismisses Layouts with its close button and restores editor focus", async () => {
    const {editor, iframe} = await mountEditor()
    const focus = vi.spyOn(iframe, "focus")
    editor.shadowRoot!.querySelector<HTMLButtonElement>('.document-layouts-close[aria-label="Hide layouts"]')!.click()
    await vi.waitFor(() => expect(editor.shadowRoot!.querySelector(".document-layouts-panel:not([inert]) .document-layouts-bar")).toBeNull())
    expect(focus).toHaveBeenCalledWith({preventScroll: true})
    expect(editor.shadowRoot!.querySelector(".document-layouts-bar")).not.toBeNull()
    expect(editor.shadowRoot!.querySelector(".document-layouts-panel")!.getAttribute("aria-hidden")).toBe("true")
    expect(editor.shadowRoot!.querySelector("dom-editor-toolbox")).not.toBeNull()
  })

  it("keeps native pointer focus in the editor when pressing a bottom layout card", async () => {
    const {editor, iframe} = await mountEditor()
    const button = editor.shadowRoot!.querySelector<HTMLButtonElement>('.document-layouts-bar [data-mode="canvas"]')!
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(true)
    iframe.focus()
    for(const type of ["pointerdown", "mousedown"]) {
      const event = new MouseEvent(type, {button: 0, bubbles: true, composed: true, cancelable: true})
      button.querySelector("span")!.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect(editor.shadowRoot!.activeElement).toBe(iframe)
      const secondary = new MouseEvent(type, {button: 2, bubbles: true, composed: true, cancelable: true})
      button.dispatchEvent(secondary)
      expect(secondary.defaultPrevented).toBe(false)
    }
    button.click()
    expect(execute).toHaveBeenCalledWith({type: "setDocumentLayout", mode: "canvas", expectedMode: "document"})
  })

  it.each([true, false])("focuses the editor only after a successful layout switch: %s", async changed => {
    const {editor, iframe} = await mountEditor()
    let complete!: (value: boolean) => void
    vi.spyOn(editor, "execute").mockImplementation(() => new Promise(resolve => { complete = resolve }))
    const focus = vi.spyOn(iframe, "focus")
    const button = editor.shadowRoot!.querySelector<HTMLButtonElement>('.document-layouts-bar [data-mode="canvas"]')!
    button.focus()
    button.click()
    expect(focus).not.toHaveBeenCalled()
    complete(changed)
    await editor.updateComplete
    await editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!.updateComplete
    await Promise.resolve()
    if(changed) await vi.waitFor(() => expect(focus).toHaveBeenCalledWith({preventScroll: true}))
    else expect(focus).not.toHaveBeenCalled()
  })

  it("switches document layouts immediately without confirmation", async () => {
    const {editor, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(true)
    window.dispatchEvent(new MessageEvent("message", {
      data: {
        type: selectionChangeEvent,
        detail: {
          path: [{path: [], name: "Document", icon: "Document"}],
          nodeSelected: true,
          documentLayout: {mode: "document", canConvert: true, zoom: 100},
        },
      },
      source: editorWindow,
    }))
    await editor.updateComplete
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    const change = toolbox.shadowRoot!.querySelector<HTMLButtonElement>('[data-mode="canvas"]')!
    const confirm = vi.fn().mockReturnValue(false)
    vi.stubGlobal("confirm", confirm)

    change.click()
    expect(confirm).not.toHaveBeenCalled()
    await Promise.resolve()
    expect(execute).toHaveBeenCalledWith({
      type: "setDocumentLayout",
      mode: "canvas",
      expectedMode: "document",
    })
  })

  it("projects a BODY selection onto the clickable Pages root", async () => {
    const {editor, iframe, editorWindow} = await mountEditor()
    iframe.contentDocument!.body.innerHTML = '<!--keep--><webwriter-pages role="document"></webwriter-pages>'
    await Promise.resolve()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    window.dispatchEvent(new MessageEvent("message", {source: editorWindow,
      data: {type: selectionChangeEvent, detail: {path: [{path: [], name: "Document", icon: "Document"}], nodeSelected: true}},
    }))
    await editor.updateComplete
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    await breadcrumb.updateComplete
    expect(breadcrumb.fillElement).toMatchObject({path: [1], fillViewport: true})
    expect(breadcrumb.shadowRoot!.querySelector('.item[data-path=""], .separator-equals')).toBeNull()
    const pages = breadcrumb.shadowRoot!.querySelector<HTMLButtonElement>('.item[data-path="1"]')!
    expect(pages.classList.contains("node-selected")).toBe(true)
    pages.click()
    expect(execute).toHaveBeenCalledWith({type: "selectNode", path: [1]})
    expect(editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!.documentSelected).toBe(true)
  })

  it("uses a document layout as the breadcrumb tree root and exposes the Document toolbox", async () => {
    const {editor, iframe, editorWindow} = await mountEditor()
    iframe.contentDocument!.body.innerHTML = '<demo-widget role="document"><p>Slide</p></demo-widget>'
    await Promise.resolve()

    window.dispatchEvent(new MessageEvent("message", {
      data: {
        type: selectionChangeEvent,
        detail: {
          path: [{path: [0], name: "Content", icon: "Section"}],
          nodeSelected: true,
        },
      },
      source: editorWindow,
    }))
    await editor.updateComplete

    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    await breadcrumb.updateComplete
    await toolbox.updateComplete

    // The whole outline is only handed over while its popup is open.
    expect(breadcrumb.tree).toBeNull()
    expect(breadcrumb.pathItems).toEqual([expect.objectContaining({path: [0], children: [expect.objectContaining({path: [0, 0]})]})])
    expect((editor as any).documentTree.path).toEqual([0])
    expect((editor as any).documentTree.children).toHaveLength(1)
    expect(Array.from(breadcrumb.shadowRoot!.querySelectorAll<HTMLButtonElement>("button.item"))
      .map(button => button.textContent?.trim())).toEqual(["Content"])
    expect(toolbox.documentSelected).toBe(true)
    expect(toolbox.shadowRoot!.querySelector<HTMLButtonElement>('button[data-tool="Edit"]')!
      .getAttribute("aria-label")).toBe("Edit Document")
  })

  it("selects a breadcrumb section without opening its toolbox", async () => {
    const {editor, iframe, editorWindow} = await mountEditor()
    iframe.contentDocument!.body.innerHTML = "<blockquote><p>hello</p></blockquote>"
    const path = [
      {path: [], name: "Document", icon: "Document"},
      {
        path: [0, 0],
        name: "Paragraph",
        icon: "Paragraph",
        sections: [{path: [0], type: "blockquote" as const, name: "Quote", icon: "Quote"}],
      },
    ]
    window.dispatchEvent(new MessageEvent("message", {
      data: {type: selectionChangeEvent, detail: {path}},
      source: editorWindow,
    }))
    await editor.updateComplete
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    await breadcrumb.updateComplete

    breadcrumb.shadowRoot!.querySelector<HTMLButtonElement>('.section-item[data-section-path="0"]')!.click()
    await Promise.resolve()
    expect(execute).toHaveBeenCalledWith({type: "selectSection", path: [0]})

    window.dispatchEvent(new MessageEvent("message", {
      data: {
        type: selectionChangeEvent,
        detail: {path, section: {path: [0], type: "blockquote"}},
      },
      source: editorWindow,
    }))
    await editor.updateComplete
    await breadcrumb.updateComplete
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    await toolbox.updateComplete

    expect(breadcrumb.shadowRoot!.querySelector('.section-item[aria-pressed="true"]')).not.toBeNull()
    expect(toolbox.activeTool).toBeNull()
    expect(toolbox.shadowRoot!.querySelector<HTMLButtonElement>('[data-tool="Edit"]')!.getAttribute("aria-label")).toBe("Edit Quote")
  }, 30_000)

  it("renders package widget names and icons in breadcrumbs and the document tree", async () => {
    const {editor} = await mountEditor()
    await vi.waitFor(() => expect((editor as any).editorWindow).not.toBeNull())
    const iframe = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.editor-frame")!
    const editorWindow = iframe.contentWindow!
    ;(editor as unknown as {installedPackages: WebWriterPackage[]}).installedPackages = [demoPackage]

    window.dispatchEvent(new MessageEvent("message", {
      data: {
        type: selectionChangeEvent,
        bridgeNonce: (editor as any).bridgeNonce,
        detail: {
          path: [
            {path: [], name: "Document", icon: "Document"},
            {
              path: [0],
              name: "Demo Widget",
              icon: "Packages",
              iconUrl: "https://example.com/demo.svg",
            },
          ],
        },
      },
      source: editorWindow,
    }))
    await editor.updateComplete

    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    await breadcrumb.updateComplete
    const editorDocument = (editor as unknown as {editorDocument: Document}).editorDocument!
    editorDocument.body.innerHTML = "<webwriter-demo></webwriter-demo>"
    const widget = Array.from(breadcrumb.shadowRoot!.querySelectorAll<HTMLButtonElement>("button.item"))[1]
    expect(widget.textContent?.trim()).toBe("Demo Widget")
    expect(widget.querySelector('img[src="https://example.com/demo.svg"]')).not.toBeNull()

    const tree = (editor as unknown as {buildDocumentTree(): DocumentTreeItem}).buildDocumentTree()
    expect(tree.children[0]).toEqual(expect.objectContaining({
      name: "Demo Widget",
      icon: "Packages",
      iconUrl: "https://example.com/demo.svg",
    }))
  })

  it("uses package presentation for nested uninsertable widgets in the outline", async () => {
    const {editor, iframe} = await mountEditor()
    const pkg: WebWriterPackage = {
      ...demoPackage,
      iconUrl: "https://example.com/package.svg",
      members: [{
        ...demoPackage.members[0],
        id: "@webwriter/demo@1.0.0:./widgets/webwriter-task-prompt",
        label: "webwriter-task-prompt",
        tagName: "webwriter-task-prompt",
        insertable: false,
        iconUrl: "https://example.com/member.svg",
      }],
    }
    ;(editor as unknown as {installedPackages: WebWriterPackage[]}).installedPackages = [pkg]
    iframe.contentDocument!.body.innerHTML = "<blockquote><webwriter-task-prompt></webwriter-task-prompt></blockquote>"

    const tree = (editor as unknown as {buildDocumentTree(): DocumentTreeItem}).buildDocumentTree()
    const findWidget = (item: DocumentTreeItem): DocumentTreeItem | undefined =>
      item.path.length > 0 && item.name === "Task Prompt" ? item : item.children.map(findWidget).find(Boolean)
    const widget = findWidget(tree)
    expect(widget).toMatchObject({
      name: "Task Prompt",
      icon: "Packages",
      iconUrl: "https://example.com/package.svg",
    })
  })

  it("omits summary and formula descendants from outline data while preserving authored paths", async () => {
    const {editor, iframe} = await mountEditor()
    iframe.contentDocument!.body.innerHTML = '<details open><summary><b>Title</b><test-widget></test-widget></summary><!--keep--><p>Body<math><mi>x</mi></math></p></details><math display="block"><mfrac><mn>1</mn><mn>2</mn></mfrac></math>'
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    await breadcrumb.updateComplete
    breadcrumb.shadowRoot!.querySelector<HTMLButtonElement>(".separator-trigger")!.click()
    await editor.updateComplete
    await breadcrumb.updateComplete
    expect(breadcrumb.treeOpen).toBe(true)
    expect(breadcrumb.tree!.children.map(item => ({path: item.path, name: item.name}))).toEqual([{path: [0], name: "Details"}, {path: [1], name: "Formula"}])
    expect(breadcrumb.tree!.children[1]).toMatchObject({icon: "Formula", children: []})
    expect(breadcrumb.tree!.children[0].children.map(item => ({path: item.path, name: item.name}))).toEqual([{path: [0, 2], name: "Paragraph"}])
    expect(breadcrumb.shadowRoot!.querySelector("ribbon-menu#document-tree")).not.toBeNull()
    expect(Array.from(breadcrumb.shadowRoot!.querySelectorAll(".breadcrumb-list .item-label"), item => item.textContent)).toEqual(["Document"])
  })

  it.each([false, true])("lists content from every table cell under the table (isolated frame: %s)", async isolated => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const body = iframe.contentDocument!.body
    body.innerHTML = '<table><caption>Caption</caption><colgroup><col></colgroup><!--keep--><thead><tr><th><p>Heading</p></th><th></th></tr></thead>'
      + '<tbody><tr><td></td><td><!--keep--><figure><img src="cell.png"><figcaption>Image caption</figcaption></figure><test-widget></test-widget></td></tr>'
      + '<tr><td><table><tbody><tr><td><video></video></td></tr></tbody></table></td><td><p>Body</p></td></tr></tbody>'
      + '<tfoot><tr><td><audio></audio></td></tr></tfoot></table><p>After</p>'
    const before = body.innerHTML
    if(isolated) {
      host.editorOpaque = true
      vi.spyOn(host, "isEditorMessage").mockReturnValue(true)
      window.dispatchEvent(new MessageEvent("message", {source: iframe.contentWindow, data: frameUpdate(host, iframe.contentDocument!)}))
      host.editorDocument = null
    }
    const tree = host.buildDocumentTree() as DocumentTreeItem
    expect(tree.children.map(item => item.name)).toEqual(["Table", "Paragraph"])
    expect(tree.children[0].children.map(item => ({name: item.name, path: item.path}))).toEqual([
      {name: "Paragraph", path: [0, 3, 0, 0, 0]},
      {name: "Image", path: [0, 4, 0, 1, 1]},
      {name: "Widget", path: [0, 4, 0, 1, 2]},
      {name: "Table", path: [0, 4, 1, 0, 0]},
      {name: "Paragraph", path: [0, 4, 1, 1, 0]},
      {name: "Audio", path: [0, 5, 0, 0, 0]},
    ])
    expect(tree.children[0].children[3].children).toMatchObject([
      {name: "Video", path: [0, 4, 1, 0, 0, 0, 0, 0, 0]},
    ])
    expect(body.innerHTML).toBe(before)
  })

})
