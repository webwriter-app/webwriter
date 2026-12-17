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

describe("DomEditor file actions", () => {
  it("marks authored language mutations as unsaved", async () => {
    const {editor, iframe} = await mountEditor()
    await new Promise(resolve => setTimeout(resolve, 0))
    iframe.contentDocument!.documentElement.setAttribute("lang", "de")
    await vi.waitFor(() => expect((editor as any).fileDirty).toBe(true))
  })

  it("marks authored iframe mutations as unsaved", async () => {
    const {editor, iframe} = await mountEditor()
    await new Promise(resolve => setTimeout(resolve, 0))

    const paragraph = iframe.contentDocument!.createElement("p")
    paragraph.textContent = "Content"
    iframe.contentDocument!.body.append(paragraph)

    await vi.waitFor(() => expect((editor as any).fileDirty).toBe(true))
    await editor.updateComplete
    expect((editor.shadowRoot!.querySelector("app-ribbon") as any).fileDirty).toBe(true)
  })

  it("keeps a fresh document clean when it is empty or contains one empty paragraph", async () => {
    const {editor, iframe} = await mountEditor()
    await new Promise(resolve => setTimeout(resolve, 0))

    const body = iframe.contentDocument!.body
    const paragraph = iframe.contentDocument!.createElement("p")
    body.replaceChildren(paragraph)

    await new Promise(resolve => setTimeout(resolve, 0))
    expect((editor as any).fileDirty).toBe(false)

    body.replaceChildren()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect((editor as any).fileDirty).toBe(false)
  })

  it.each([
    ["body", "style", "background: red"],
    ["html", "dir", "rtl"],
    ["head", "id", "metadata"],
    ["p", "id", "empty-paragraph"],
    ["p", "contenteditable", "false"],
  ])("tracks attribute-only edits to a fresh %s", async (tag, name, value) => {
    const {editor, iframe} = await mountEditor()
    await vi.waitFor(() => expect((editor as any).dirtyTrackingReady).toBe(true))
    const doc = iframe.contentDocument!
    doc.body.innerHTML = "<p></p>"
    doc.querySelector(tag)!.setAttribute(name, value)
    await vi.waitFor(() => expect((editor as any).fileDirty).toBe(true))
    const unload = new Event("beforeunload", {cancelable: true})
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(true)
  })

  it("tracks edits inside existing and newly inserted nested template fragments", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    await vi.waitFor(() => expect(host.dirtyTrackingReady).toBe(true))
    const doc = iframe.contentDocument!
    doc.body.innerHTML = "<template><p>before</p></template>"
    await vi.waitFor(() => expect(host.fileDirty).toBe(true))
    host.fileHandle = {name: "saved.html"}
    host.fileDirty = false
    let revision = host.documentChangeSequence
    const template = doc.querySelector("template")!
    template.content.querySelector("p")!.textContent = "after"
    await vi.waitFor(() => expect(host.fileDirty).toBe(true))
    expect(host.documentChangeSequence).toBeGreaterThan(revision)
    template.innerHTML = "<template><b>nested</b></template>"
    await new Promise(resolve => setTimeout(resolve, 0))
    host.fileDirty = false
    revision = host.documentChangeSequence
    template.content.querySelector("template")!.content.querySelector("b")!.setAttribute("title", "authored")
    await vi.waitFor(() => expect(host.fileDirty).toBe(true))
    expect(host.documentChangeSequence).toBeGreaterThan(revision)
    template.remove()
    await new Promise(resolve => setTimeout(resolve, 0))
    host.fileDirty = false
    revision = host.documentChangeSequence
    template.content.append(doc.createElement("p"))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(host.fileDirty).toBe(false)
    expect(host.documentChangeSequence).toBe(revision)
  })

  it("clears unsaved changes when the styles on an otherwise empty paragraph are cleared", async () => {
    const {editor, iframe} = await mountEditor()
    await new Promise(resolve => setTimeout(resolve, 0))
    const paragraph = iframe.contentDocument!.createElement("p")
    iframe.contentDocument!.body.replaceChildren(paragraph)
    paragraph.style.padding = "8px"
    await vi.waitFor(() => expect((editor as any).fileDirty).toBe(true))
    paragraph.style.padding = ""
    await vi.waitFor(() => expect((editor as any).fileDirty).toBe(false))
  })

  it("checkpoints authored changes once and removes the draft when the document becomes empty", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    host.documentSettingsId = "local:document"
    const previous = {id: "previous-draft", documentKey: "source:local:document", title: "Previous draft", updatedAt: 1}
    host.recoveredDocuments = [previous]
    host.documentRecoveryNoticeOpen = true
    const write = vi.spyOn(documentRecoveryStorage, "writeDocumentRecovery")
      .mockImplementation(async record => ({record, replacedIds: [previous.id]}))
    const remove = vi.spyOn(documentRecoveryStorage, "deleteDocumentRecovery").mockResolvedValue()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue("<html><body><p>Draft</p></body></html>")
    await vi.waitFor(() => expect(host.dirtyTrackingReady).toBe(true))

    await host.checkpointDocument()
    expect(execute).not.toHaveBeenCalled()

    iframe.contentDocument!.body.innerHTML = "<p>Draft</p>"
    await vi.waitFor(() => expect(host.fileDirty).toBe(true))
    await host.checkpointDocument()
    const id = host.documentRecoveryCheckpoint.id
    expect(write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({id, documentKey: previous.documentKey}), "<html><body><p>Draft</p></body></html>")
    expect(host.recoveredDocuments).toEqual([])
    expect(host.documentRecoveryNoticeOpen).toBe(false)
    expect(host.documentRecoveryUnchanged).toBe(true)
    await host.checkpointDocument()
    expect(write).toHaveBeenCalledOnce()

    iframe.contentDocument!.body.innerHTML = "<p><br></p>"
    execute.mockResolvedValue(null)
    await vi.waitFor(() => expect(host.documentRecoveryUnchanged).toBe(false))
    await host.checkpointDocument()
    expect(remove).toHaveBeenCalledExactlyOnceWith(id)
    expect(write).toHaveBeenCalledOnce()
    expect(host.documentRecoveryCheckpoint).toBeNull()
  })

  it("captures recovery after a pause in editing, at the latest after the staleness limit, and at once when hidden", async () => {
    const poll = documentRecoveryPollMs, quiet = documentRecoveryQuietMs, limit = documentRecoveryMaxStalenessMs
    // The scenario below pauses twice within one limit and types with gaps of whole polls.
    expect(quiet % poll).toBe(0)
    expect(limit % poll).toBe(0)
    expect(2 * quiet).toBeLessThanOrEqual(limit)
    expect(quiet).toBeGreaterThan(2 * poll)
    vi.useFakeTimers({toFake: ["setInterval", "clearInterval", "Date"]})
    const visibility = vi.spyOn(document, "visibilityState", "get")
    try {
      const timers = vi.spyOn(globalThis, "setInterval")
      const polled: number[] = []
      const {editor, iframe} = await mountEditor(editor => {
        const host = editor as any, run = host.pollDocumentRecovery
        host.pollDocumentRecovery = () => { polled.push(Date.now()); run() }
      })
      const host = editor as any
      expect(timers).toHaveBeenCalledWith(host.pollDocumentRecovery, poll)
      const html = "<html><body><p>Draft</p></body></html>"
      const write = vi.spyOn(documentRecoveryStorage, "writeDocumentRecovery").mockImplementation(async record => ({record, replacedIds: []}))
      let hold = false, release = () => {}
      const execute = vi.spyOn(editor, "execute").mockImplementation(async command =>
        command.type === "captureDocumentRecovery" && hold ? new Promise<string>(resolve => { release = () => resolve(html) }) : html)
      const captures = () => execute.mock.calls.filter(([command]) => command.type === "captureDocumentRecovery").length
      await vi.waitFor(() => expect(host.dirtyTrackingReady).toBe(true))
      const settle = () => new Promise(resolve => setTimeout(resolve, 0))
      const body = iframe.contentDocument!.body
      let edits = 0
      const edit = async () => {
        const revision = host.documentChangeSequence
        body.innerHTML = `<p>Draft ${++edits}</p>`
        await settle()
        expect(host.documentChangeSequence).toBeGreaterThan(revision)
        expect(host.fileDirty).toBe(true)
      }
      // Keeps editing for a duration, never pausing for the quiet period.
      const typeFor = async (duration: number) => {
        for(let left = duration; left > 0; left -= quiet - poll) {
          await edit()
          await vi.advanceTimersByTimeAsync(Math.min(quiet - poll, left))
        }
      }
      // Start on a poll, so that every later poll falls on a whole step.
      await vi.advanceTimersByTimeAsync(poll)
      await vi.advanceTimersByTimeAsync(poll - (Date.now() - polled.at(-1)!))
      expect(Date.now()).toBe(polled.at(-1))

      // Each edit postpones the capture until the author has paused.
      await typeFor(2 * (quiet - poll))
      expect(captures()).toBe(0)
      await vi.advanceTimersByTimeAsync(poll)
      expect(captures()).toBe(1)
      expect(host.documentRecoveryUnchanged).toBe(true)
      await vi.advanceTimersByTimeAsync(limit + quiet)
      expect(captures()).toBe(1)

      // Uninterrupted editing is captured once it is the limit behind.
      await typeFor(limit - poll)
      expect(captures()).toBe(1)
      write.mockRejectedValueOnce(new Error("Quota"))
      await typeFor(poll)
      expect(captures()).toBe(2)
      expect(host.documentRecoveryError).toContain("Quota")

      // A failed capture saved nothing: it is retried after its delay, not a limit later.
      const retryDelay = host.documentRecoveryRetryAt - Date.now()
      expect(retryDelay).toBeGreaterThan(poll)
      expect(retryDelay).toBeLessThan(limit)
      await typeFor(retryDelay - poll)
      expect(captures()).toBe(2)
      hold = true
      await typeFor(poll)
      expect(captures()).toBe(3)

      // Edits made while a capture runs count from its start, not from the first edit of the run.
      hold = false
      await edit()
      release()
      await settle()
      expect(host.documentRecoveryWrite).toBeUndefined()
      expect(host.documentRecoveryError).toBe("")
      expect(host.documentRecoveryUnchanged).toBe(false)
      await typeFor(limit - poll)
      expect(captures()).toBe(3)
      await typeFor(poll)
      expect(captures()).toBe(4)

      // A page being hidden may never run again: capture without waiting.
      await edit()
      document.dispatchEvent(new Event("visibilitychange"))
      expect(captures()).toBe(4)
      visibility.mockReturnValue("hidden")
      document.dispatchEvent(new Event("visibilitychange"))
      expect(captures()).toBe(5)

      // The poll ends with the editor.
      await settle()
      await edit()
      editor.remove()
      await vi.advanceTimersByTimeAsync(limit + quiet)
      expect(captures()).toBe(5)
    }
    finally {
      visibility.mockRestore()
      vi.useRealTimers()
    }
  })

  it("keeps a draft if navigation is cancelled and retires it after the page leaves", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const id = crypto.randomUUID()
    const release = vi.fn()
    let finishWrite!: () => void
    host.documentRecoveryWrite = new Promise<void>(resolve => { finishWrite = resolve })
    host.activeDocumentRecovery = {id, release}
    host.documentRecoveryCheckpoint = {id, title: "Draft", updatedAt: 1}
    host.fileDirty = true
    const remove = vi.spyOn(documentRecoveryStorage, "deleteDocumentRecovery").mockResolvedValue()
    try {
      const warning = new Event("beforeunload", {cancelable: true})
      window.dispatchEvent(warning)
      expect(warning.defaultPrevented).toBe(true)
      expect(documentRecoveryStorage.discardedDocumentRecoveryIds().has(id)).toBe(false)
      expect(host.documentRecoveryCheckpoint.id).toBe(id)
      expect(remove).not.toHaveBeenCalled()

      window.dispatchEvent(new Event("pagehide"))
      expect(documentRecoveryStorage.discardedDocumentRecoveryIds().has(id)).toBe(true)
      expect(host.documentRecoveryCheckpoint).toBeNull()
      expect(remove).not.toHaveBeenCalled()
      finishWrite()
      await vi.waitFor(() => {
        expect(remove).toHaveBeenCalledExactlyOnceWith(id)
        expect(release).toHaveBeenCalledOnce()
      })
    }
    finally {
      finishWrite()
      localStorage.removeItem("webwriter-document-recovery-discarded:" + id)
    }
  })

  it.each(["New", "Open local", "Open cloud"])("keeps the recovery draft until %s completes a confirmed switch", async action => {
    const {editor, iframe, editorWindow} = await mountEditor()
    const host = editor as any
    const id = crypto.randomUUID()
    const release = vi.fn()
    const record = {id, title: "Draft", updatedAt: 1}
    host.activeDocumentRecovery = {id, release}
    host.documentRecoveryCheckpoint = record
    host.fileDirty = true
    const confirm = vi.fn().mockReturnValue(false)
    vi.stubGlobal("confirm", confirm)
    const remove = vi.spyOn(documentRecoveryStorage, "deleteDocumentRecovery").mockResolvedValue()
    const file = new File(["<p>Opened</p>"], "opened.html")
    const picker = vi.fn().mockRejectedValueOnce(new DOMException("Cancelled", "AbortError"))
      .mockResolvedValue([{name: file.name, getFile: async () => file}])
    vi.stubGlobal("showOpenFilePicker", picker)
    host.backendClient = {apiBaseUrl: "http://localhost:1234/api", getDocument: async () => ({
      id: "lesson", title: "Lesson", content: "<p>Opened</p>", format: "html",
    })}
    const switchDocument = () => action === "New" ? host.newDocument("document")
      : action === "Open local" ? host.openDocument() : host.openBackendDocument("lesson")
    try {
      await switchDocument()
      expect(host.documentRecoveryCheckpoint).toBe(record)
      expect(host.editorIframe()).toBe(iframe)
      expect(remove).not.toHaveBeenCalled()
      confirm.mockReturnValue(true)
      if(action === "Open local") {
        await switchDocument()
        expect(host.documentRecoveryCheckpoint).toBe(record)
        expect(host.editorIframe()).toBe(iframe)
        expect(host.fileError).toBe("")
        expect(remove).not.toHaveBeenCalled()
      }

      let ready!: (value: Window) => void
      const wait = vi.spyOn(host, "waitForEditorWindow").mockReturnValue(new Promise<Window>(resolve => { ready = resolve }))
      const switching = switchDocument()
      await vi.waitFor(() => expect(wait).toHaveBeenCalled())
      expect(documentRecoveryStorage.discardedDocumentRecoveryIds().has(id)).toBe(false)
      expect(remove).not.toHaveBeenCalled()
      expect(release).not.toHaveBeenCalled()
      ready(editorWindow)
      await switching
      expect(host.editorIframe()).not.toBe(iframe)
      expect(host.documentRecoveryCheckpoint).toBeNull()
      await vi.waitFor(() => {
        expect(remove).toHaveBeenCalledExactlyOnceWith(id)
        expect(release).toHaveBeenCalledOnce()
      })
    }
    finally { localStorage.removeItem("webwriter-document-recovery-discarded:" + id) }
  })

  it("keeps a confirmed switch's recovery draft when the replacement cannot initialize", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const id = crypto.randomUUID()
    const release = vi.fn()
    host.activeDocumentRecovery = {id, release}
    host.documentRecoveryCheckpoint = {id, title: "Draft", updatedAt: 1}
    host.fileDirty = true
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true))
    vi.spyOn(host, "waitForEditorWindow").mockRejectedValue(new Error("Frame failed"))
    vi.spyOn(console, "error").mockImplementation(() => {})
    const remove = vi.spyOn(documentRecoveryStorage, "deleteDocumentRecovery").mockResolvedValue()

    await host.newDocument("document")
    expect(host.fileError).toBe("Frame failed")
    expect(documentRecoveryStorage.discardedDocumentRecoveryIds().has(id)).toBe(false)
    expect(remove).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledOnce()
  })

  it.each(["empty", "empty text", "placeholder break"])("clears unsaved changes for a fresh paragraph with %s content", async content => {
    const {editor, iframe} = await mountEditor()
    await new Promise(resolve => setTimeout(resolve, 0))
    const host = editor as any
    const doc = iframe.contentDocument!
    doc.body.innerHTML = "<p>Content</p>"
    await vi.waitFor(() => expect(host.fileDirty).toBe(true))

    const paragraph = doc.body.firstElementChild!
    paragraph.replaceChildren(...(content === "empty" ? [] : [doc.createTextNode("")]))
    if(content === "placeholder break") paragraph.append(doc.createElement("br"))

    await vi.waitFor(() => expect(host.fileDirty).toBe(false))
    await editor.updateComplete
    expect((editor.shadowRoot!.querySelector("app-ribbon") as AppRibbon).fileDirty).toBe(false)
    const unload = new Event("beforeunload", {cancelable: true})
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(false)
    const confirm = vi.fn().mockReturnValue(false)
    vi.stubGlobal("confirm", confirm)
    const reload = vi.spyOn(host, "reloadDocument").mockResolvedValue(undefined)
    await host.newDocument()
    expect(confirm).not.toHaveBeenCalled()
    expect(reload).toHaveBeenCalledOnce()
  })

  it.each([
    "<p>Text</p>",
    "<p> </p>",
    '<p><img src="image.png"></p>',
    "<p><test-widget></test-widget></p>",
    "<p><br><br></p>",
    "<p></p><p></p>",
    '<p style="padding: 8px"></p>',
    '<p style="border: 1px solid black"><br></p>',
  ])("keeps authored content dirty in a fresh document: %s", async html => {
    const {editor, iframe} = await mountEditor()
    await new Promise(resolve => setTimeout(resolve, 0))
    iframe.contentDocument!.body.innerHTML = html
    await vi.waitFor(() => expect((editor as any).fileDirty).toBe(true))
    const unload = new Event("beforeunload", {cancelable: true})
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(true)
  })

  it.each(["local", "development-server"])("tracks an empty paragraph as a change once the document has been saved to %s", async storageLocation => {
    const {editor, iframe} = await mountEditor()
    await new Promise(resolve => setTimeout(resolve, 0))
    if(storageLocation === "local") (editor as any).fileHandle = {name: "saved.html"}
    else (editor as any).backendDocumentId = "saved"

    iframe.contentDocument!.body.innerHTML = "<p><br></p>"

    await vi.waitFor(() => expect((editor as any).fileDirty).toBe(true))
  })

  it("saves serialized HTML through the File System Access API and clears the dirty marker", async () => {
    const {editor} = await mountEditor()
    const draft = seedRecoveryDraft(editor)
    const remove = vi.spyOn(documentRecoveryStorage, "deleteDocumentRecovery").mockResolvedValue()
    const write = vi.fn().mockResolvedValue(undefined)
    const close = vi.fn().mockResolvedValue(undefined)
    const handle = {
      name: "lesson.html",
      getFile: vi.fn(),
      createWritable: vi.fn().mockResolvedValue({write, close}),
    }
    const picker = vi.fn().mockResolvedValue(handle)
    vi.stubGlobal("showSaveFilePicker", picker)
    const execute = mockSaveSnapshot(editor, "<!DOCTYPE html><html><body><p>Saved</p></body></html>")
    ;(editor as any).fileDirty = true

    await (editor as any).saveDocument()

    expect(picker).toHaveBeenCalledWith(expect.objectContaining({
      types: [
        {description: "HTML document (.html)", accept: {"text/html": [".html", ".htm"]}},
        {description: "Offline HTML document (.offline.html)", accept: {"text/html": [".offline.html"]}},
      ],
    }))
    expect(picker.mock.calls[0][0]).not.toHaveProperty("suggestedName")
    expect(execute).toHaveBeenCalledWith({type: "prepareVersionSave", offline: false})
    expect(handle.createWritable).toHaveBeenCalledTimes(1)
    expect(write).toHaveBeenCalledTimes(1)
    const blob = write.mock.calls[0][0] as Blob
    await expect(blob.text()).resolves.toContain("<p>Saved</p>")
    expect(close).toHaveBeenCalledTimes(1)
    expect(execute).toHaveBeenCalledWith({type: "recordVersionSave", checkpointId: "saved-checkpoint"})
    expect((editor as any).fileName).toBe("lesson")
    expect((editor as any).fileDirty).toBe(false)
    expect(remove).toHaveBeenCalledExactlyOnceWith(draft.id, expect.any(AbortSignal))
    expect((editor as any).documentRecoveryCheckpoint).toBeNull()
    expect(new URL(location.href).searchParams.get("open")).toBe(`local:${(editor as any).recentDocuments[0].id}`)
  })

  it("routes the quick Save button to Save As for a document without a file handle", async () => {
    const {editor} = await mountEditor()
    const handle = {
      name: "quick-save.html",
      getFile: vi.fn(),
      createWritable: vi.fn().mockResolvedValue({
        write: vi.fn().mockResolvedValue(undefined),
        close: vi.fn().mockResolvedValue(undefined),
      }),
    }
    const picker = vi.fn().mockResolvedValue(handle)
    vi.stubGlobal("showSaveFilePicker", picker)
    mockSaveSnapshot(editor, "<!DOCTYPE html><html><body></body></html>")

    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    await ribbon.updateComplete
    const save = ribbon.shadowRoot!.querySelector<RibbonButton>("ribbon-button.file-save-action")!
    await save.updateComplete
    save.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.click()

    await vi.waitFor(() => expect((editor as any).fileHandle).toBe(handle))
    expect(picker).toHaveBeenCalledOnce()
  })

  it.each(["local", "development-server"])("records no saved version after a failed %s save", async storageLocation => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.storageLocation = storageLocation
    if(storageLocation === "development-server") {configureCloudStorage(host); host.backendDocumentId = "saved"}
    host.fileDirty = true
    vi.spyOn(host, "reportFileError").mockImplementation(() => {})
    const failure = new Error("Save failed")
    const draft = seedRecoveryDraft(editor)
    const remove = vi.spyOn(documentRecoveryStorage, "deleteDocumentRecovery").mockResolvedValue()
    host.backendClient = {updateDocument: vi.fn().mockRejectedValue(failure)}
    vi.stubGlobal("showSaveFilePicker", vi.fn().mockResolvedValue({name: "failed.html",
      createWritable: async () => ({write: async () => {}, close: async () => {throw failure}})}))
    const execute = mockSaveSnapshot(editor, "<p>Unsaved</p>")
    await host.saveDocument()
    expect(execute).toHaveBeenCalledWith({type: "prepareVersionSave", offline: false})
    expect(execute).not.toHaveBeenCalledWith(expect.objectContaining({type: "recordVersionSave"}))
    expect(host.fileDirty).toBe(true)
    expect(host.documentRecoveryCheckpoint).toBe(draft)
    expect(remove).not.toHaveBeenCalled()
  })

  it("keeps the recovery draft when Save As is cancelled in the writable file picker", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const draft = seedRecoveryDraft(editor)
    const remove = vi.spyOn(documentRecoveryStorage, "deleteDocumentRecovery").mockResolvedValue()
    vi.stubGlobal("showSaveFilePicker", vi.fn().mockRejectedValue(new DOMException("Cancelled", "AbortError")))
    const execute = mockSaveSnapshot(editor, "<p>Draft</p>")

    await host.saveDocument(true)
    expect(host.documentRecoveryCheckpoint).toBe(draft)
    expect(remove).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalledWith(expect.objectContaining({type: "prepareVersionSave"}))
  })

  it("cancels saved draft cleanup when another edit arrives before the deletion commits", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const draft = seedRecoveryDraft(editor)
    const remove = vi.spyOn(documentRecoveryStorage, "deleteDocumentRecovery").mockImplementation((_id, signal) =>
      new Promise((resolve, reject) => {
        if(!signal) { resolve(); return }
        signal.addEventListener("abort", () => reject(signal.reason), {once: true})
      }))
    host.fileHandle = {name: "lesson.html", createWritable: async () => ({write: async () => {}, close: async () => {}})}
    mockSaveSnapshot(editor, "<p>Saved</p>")
    const saving = host.saveDocument()
    await vi.waitFor(() => expect(remove).toHaveBeenCalledExactlyOnceWith(draft.id, expect.any(AbortSignal)))
    iframe.contentDocument!.body.append(iframe.contentDocument!.createElement("hr"))
    await saving
    expect(host.documentRecoveryCheckpoint).toBe(draft)
    expect(host.documentRecoveryUnchanged).toBe(false)
    expect(host.fileDirty).toBe(true)
    expect(host.documentRecoveryError).toBe("")
  })

  it("uses the hidden input to open local files even when a backend is connected", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.settings = {...host.settings, cloudServicesConfigured: true, activeCloudServiceId: null}
    host.backendClient = {session: documentsSession, listDocuments: vi.fn()}
    host.storageLocation = "development-server"
    vi.stubGlobal("showOpenFilePicker", undefined)
    const reload = vi.spyOn(host, "reloadDocument").mockResolvedValue(undefined)
    const opening = host.openDocument()
    const input = editor.shadowRoot!.querySelector<HTMLInputElement>('input[type="file"]')!
    expect(input.hidden).toBe(true)
    Object.defineProperty(input, "files", {value: [new File(["<p>Imported</p>"], "import.html")]})
    input.dispatchEvent(new Event("change"))
    await opening
    expect(reload).toHaveBeenCalledWith("<p>Imported</p>", false, null, true, {discardRecovery: false, beforeSwitch: expect.any(Function)})
    expect(host.backendClient.listDocuments).not.toHaveBeenCalled()
    expect(host.fileHandle).toBeNull()
    expect(host.fileName).toBe("import")
    expect(input.isConnected).toBe(false)
    expect(host.fileOperationActive).toBe(false)
  })

  it("cleans up cancelled fallback file dialogs", async () => {
    const {editor} = await mountEditor()
    vi.stubGlobal("showOpenFilePicker", undefined)
    const host = editor as any
    const reload = vi.spyOn(host, "reloadDocument").mockResolvedValue(undefined)
    const opening = host.openDocument()
    editor.shadowRoot!.querySelector('input[type="file"]')!.dispatchEvent(new Event("cancel"))
    await opening
    expect(host.fileOperationActive).toBe(false)
    expect(reload).not.toHaveBeenCalled()
    expect(editor.shadowRoot!.querySelector('input[type="file"]')).toBeNull()
  })

  it("routes widget file conversions through the host picker and download", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.widgetConversion = {sourceId: "element-1", targets: [], imports: ["text/csv", ".CSV", ".csv", ".quiz"], exports: ["text/plain", ".txt"]}
    const output = new File(["Exported"], "quiz.txt", {type: "text/plain"})
    const execute = vi.spyOn(editor, "execute").mockImplementation(async action => action.type === "exportWidgetFile" ? output : true)
    const download = vi.spyOn(host, "triggerFileDownload").mockImplementation(() => {})
    const run = (label: string) => host.handleRibbonButtonClick(new CustomEvent("ribbon-button-click", {detail: {label}}))

    for(const [input, format] of [
      [new File(["a,b"], "quiz.csv"), ".CSV"],
      [new File(["a,b"], "quiz", {type: "text/csv"}), "text/csv"],
    ] as const) {
      run("widget-import:element-1:text/csv")
      const picker = editor.shadowRoot!.querySelector<HTMLInputElement>('input[type="file"]')!
      expect(picker.accept).toBe("text/csv,.csv")
      Object.defineProperty(picker, "files", {value: [input]})
      picker.dispatchEvent(new Event("change"))
      await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({type: "importWidgetFile", sourceId: "element-1", format, file: input}))
      expect(picker.isConnected).toBe(false)
    }

    run("widget-export:element-1:text/plain")
    await vi.waitFor(() => expect(download).toHaveBeenCalledWith(output, "quiz.txt"))
    expect(execute).toHaveBeenCalledWith({type: "exportWidgetFile", sourceId: "element-1", format: "text/plain"})
  })

  it.each([
    ["a message", new Error("Die Datei ist leer."), "Die Datei ist leer."],
    ["no message", new Error(""), "The file could not be imported into the selected widget."],
    ["a declined import", false, "The file could not be imported into the selected widget."],
  ])("shows the author why a widget file import failed (%s)", async (_name, outcome, message) => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.widgetConversion = {sourceId: "element-1", targets: [], imports: [".quiz"]}
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.spyOn(editor, "execute").mockImplementation(async () => { if(outcome instanceof Error) throw outcome; return outcome })
    host.handleRibbonButtonClick(new CustomEvent("ribbon-button-click", {detail: {label: "widget-import:element-1:.quiz"}}))
    const picker = editor.shadowRoot!.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(picker, "files", {value: [new File(["x"], "quiz.quiz")]})
    picker.dispatchEvent(new Event("change"))
    await vi.waitFor(() => expect(host.fileError).toBe(message))
  })

  it("shows the widget's message when an element conversion fails", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.widgetConversion = {sourceId: "element-1", targets: [{tag: "ww-demo"}]}
    const execute = vi.spyOn(editor, "execute").mockRejectedValue(new Error("Die Liste ist leer."))
    host.handleRibbonButtonClick(new CustomEvent("ribbon-button-click", {detail: {label: "widget-conversion:element-1:ww-demo"}}))
    await vi.waitFor(() => expect(host.fileError).toBe("Die Liste ist leer."))
    execute.mockRejectedValue(new Error(""))
    host.handleRibbonButtonClick(new CustomEvent("ribbon-button-click", {detail: {label: "widget-conversion:element-1:ww-demo"}}))
    await vi.waitFor(() => expect(host.fileError).toBe("The selected element could not be converted."))
  })

  it("prompts for the first local download name and reuses it on Save", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.fileDirty = true
    const draft = seedRecoveryDraft(editor)
    const remove = vi.spyOn(documentRecoveryStorage, "deleteDocumentRecovery").mockResolvedValue()
    vi.stubGlobal("showSaveFilePicker", undefined)
    const prompt = vi.fn().mockReturnValueOnce("Lesson").mockReturnValueOnce("Copy.html")
    vi.stubGlobal("prompt", prompt)
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test")
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    const downloads: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function(this: HTMLAnchorElement) {downloads.push(this.download)})
    mockSaveSnapshot(editor, "<p>Saved</p>")
    await host.saveDocument()
    expect(host.fileName).toBe("Lesson")
    expect(host.fileDirty).toBe(false)
    await host.saveDocument()
    expect(prompt).toHaveBeenCalledTimes(1)
    await host.saveDocument(true)
    expect(prompt).toHaveBeenCalledTimes(2)
    expect(downloads).toEqual(["Lesson.html", "Lesson.html", "Copy.html"])
    expect(host.documentRecoveryCheckpoint).toBe(draft)
    expect(remove).not.toHaveBeenCalled()
  })

  it("leaves the document unchanged when the fallback Save as prompt is cancelled", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.fileDirty = true
    vi.stubGlobal("showSaveFilePicker", undefined)
    vi.stubGlobal("prompt", vi.fn().mockReturnValue(null))
    const execute = mockSaveSnapshot(editor, "<p>Saved</p>")
    await host.saveDocument()
    expect(execute).not.toHaveBeenCalledWith(expect.objectContaining({type: "prepareVersionSave"}))
    expect(host.fileDirty).toBe(true)
    expect(host.downloadedFileName).toBeNull()
  })

  it("reports an unavailable configured cloud without invoking local file dialogs", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    configureCloudStorage(host)
    host.backendClient = null
    const open = vi.fn()
    const save = vi.fn()
    vi.stubGlobal("showOpenFilePicker", open)
    vi.stubGlobal("showSaveFilePicker", save)
    const report = vi.spyOn(host, "reportFileError").mockImplementation(() => {})
    await host.openDocument()
    await host.saveDocument()
    expect(report).toHaveBeenCalledTimes(2)
    expect(open).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })

  it("reuses the local file handle when Save is triggered again", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const write = vi.fn()
    host.fileHandle = {name: "Original.html", createWritable: async () => ({write, close: async () => {}})}
    host.fileName = "Renamed in editor"
    const picker = vi.fn()
    vi.stubGlobal("showSaveFilePicker", picker)
    host.updateDocumentSettings({proofreadingEnabled: false, commentHighlighting: false})
    mockSaveSnapshot(editor, "<p>Saved</p>")
    await host.saveDocument()
    expect(write).toHaveBeenCalledOnce()
    expect(picker).not.toHaveBeenCalled()
    expect(host.documentSettingsId).toMatch(/^local:/)
    expect(loadDocumentSettings(host.documentSettingsId)).toEqual({proofreadingEnabled: false, commentHighlighting: false})
    const id = host.documentSettingsId
    await host.saveDocument()
    expect(host.documentSettingsId).toBe(id)
  })

  it("enables automatic accessibility review only after a successful save", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.fileName = "Lesson"
    const actions: string[] = []
    const execute = vi.spyOn(editor, "execute").mockImplementation(async action => {
      actions.push(action.type)
      if(action.type === "prepareVersionSave") return {checkpointId: "saved-checkpoint", source: "<p>Saved</p>"}
      if(action.type === "recordVersionSave") return emptyVersionHistoryState()
      return true
    })
    vi.spyOn(host, "triggerFileDownload").mockImplementation(() => {})
    const picker = vi.fn().mockRejectedValue(new DOMException("canceled", "AbortError"))
    vi.spyOn(host, "filePickerWindow").mockReturnValue({showSaveFilePicker: picker})
    await host.performSaveDocument()
    expect(host.accessibilityReviewEnabled).toBe(false)
    expect(actions).toEqual([])

    picker.mockResolvedValue({name: "Lesson.html", createWritable: async () => ({write: vi.fn(), close: vi.fn()})})
    await host.performSaveDocument()
    expect(host.accessibilityReviewEnabled).toBe(true)
    expect(actions).toContain("setAccessibilityReviewEnabled")
    expect(execute).toHaveBeenCalledWith({type: "setAccessibilityReviewEnabled", enabled: true})
  })

  it("does not enable automatic accessibility review when saving the file fails", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.fileHandle = {name: "Lesson.html", createWritable: async () => {throw new Error("write failed")}}
    const execute = mockSaveSnapshot(editor, "<p>Saved</p>")
    vi.spyOn(host, "reportFileError").mockImplementation(() => {})
    await host.performSaveDocument()
    expect(host.accessibilityReviewEnabled).toBe(false)
    expect(execute).not.toHaveBeenCalledWith({type: "setAccessibilityReviewEnabled", enabled: true})
  })

  it("resets the saved-once accessibility gate for new documents and restores it for opened documents", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    vi.spyOn(host, "waitForEditorWindow").mockResolvedValue(iframe.contentWindow)
    host.accessibilityReviewEnabled = true
    await host.reloadDocument("<!doctype html><html><body></body></html>", true)
    expect(host.accessibilityReviewEnabled).toBe(false)
    await host.reloadDocument("<!doctype html><html><body><p>Opened</p></body></html>", false, null, true)
    expect(host.accessibilityReviewEnabled).toBe(true)
    await host.reloadDocument("<!doctype html><html><body></body></html>", true)
    expect(host.accessibilityReviewEnabled).toBe(false)
  })

  it("keeps the cloud endpoint and dirty state when downloading a local copy", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    configureCloudStorage(host)
    host.backendDocumentId = "cloud-file"
    host.fileName = "Cloud lesson"
    host.fileDirty = true
    const write = vi.fn()
    const handle = {name: "Local copy.html", createWritable: async () => ({write, close: async () => {}})}
    const picker = vi.fn().mockResolvedValue(handle)
    vi.stubGlobal("showSaveFilePicker", picker)
    mockSaveSnapshot(editor, "<p>Saved</p>")
    host.backendClient = {updateDocument: vi.fn().mockResolvedValue({id: "cloud-file", title: "Cloud lesson", format: "html"})}
    await host.downloadDocument()
    await host.downloadDocument()
    expect(picker).toHaveBeenCalledOnce()
    expect(write).toHaveBeenCalledTimes(2)
    expect(host.backendDocumentId).toBe("cloud-file")
    expect(host.fileName).toBe("Cloud lesson")
    expect(host.fileDirty).toBe(true)
    expect(host.accessibilityReviewEnabled).toBe(true)
    await host.saveDocument()
    expect(host.backendClient.updateDocument).toHaveBeenCalledWith("cloud-file", expect.objectContaining({title: "Cloud lesson"}))
    expect(host.fileHandle).toBe(handle)
  })

  it("uses the cloud Save as dialog to replace a selected file and keeps failures open", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    configureCloudStorage(host)
    const existing = {id: "existing", title: "Lesson", format: "html", updatedAt: "2026-09-10T12:00:00Z"}
    host.backendClient = {session: documentsSession, listDocuments: vi.fn().mockResolvedValue([{...existing, id: "earlier"}, existing]), updateDocument: vi.fn().mockRejectedValue(new Error("Save failed")), createDocument: vi.fn()}
    host.accessibilityReviewEnabled = false
    const report = vi.spyOn(host, "reportFileError").mockImplementation((error: unknown) => {host.fileError = (error as Error).message})
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true))
    mockSaveSnapshot(editor, "<p>Saved</p>")
    await host.saveDocument(true)
    const menu = editor.shadowRoot!.querySelector<OpenDocumentMenu>("open-document-menu")!
    menu.dispatchEvent(new CustomEvent("document-save", {detail: {name: "Lesson.html", id: "existing"}}))
    await vi.waitFor(() => expect(report).toHaveBeenCalledOnce())
    expect(host.accessibilityReviewEnabled).toBe(false)
    expect(host.backendClient.updateDocument).toHaveBeenCalledWith("existing", expect.objectContaining({title: "Lesson"}))
    expect(host.backendClient.createDocument).not.toHaveBeenCalled()
    expect(menu.shadowRoot!.querySelector("dialog")!.open).toBe(true)
    expect(host.documentsError).toBe("Save failed")
    host.backendClient.updateDocument.mockResolvedValue(existing)
    menu.dispatchEvent(new CustomEvent("document-save", {detail: {name: "Lesson", id: "existing"}}))
    await vi.waitFor(() => expect(menu.shadowRoot!.querySelector("dialog")!.open).toBe(false))
    expect(host.backendDocumentId).toBe("existing")
    expect(host.accessibilityReviewEnabled).toBe(true)
    await host.saveDocument(true)
    menu.fileName = "Discarded draft"
    menu.close()
    await host.saveDocument(true)
    expect(menu.fileName).toBe("Lesson.html")
  })

  it.each(["html", "offline"])("routes the %s Download submenu to local saving without changing the cloud destination", async format => {
    const {editor} = await mountEditor()
    const host = editor as any
    configureCloudStorage(host)
    host.backendDocumentId = "cloud-file"
    const write = vi.fn()
    const name = format === "offline" ? "copy.offline.html" : "copy.html"
    vi.stubGlobal("showSaveFilePicker", vi.fn().mockResolvedValue({name, createWritable: async () => ({write, close: async () => {}})}))
    const execute = mockSaveSnapshot(editor, "<p>Downloaded</p>")
    host.handleRibbonButtonClick(new CustomEvent("ribbon-button-click", {detail: {label: `download:${format}`}}))
    await vi.waitFor(() => expect(write).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(host.fileOperationActive).toBe(false))
    expect(execute).toHaveBeenCalledWith({type: "prepareVersionSave", offline: format === "offline"})
    expect(host.backendDocumentId).toBe("cloud-file")
  })

  it("offers Upload and Download only for a configured cloud, above the menu separator", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    await ribbon.updateComplete
    ribbon.shadowRoot!.querySelector('ribbon-tab[label="File"]')!.shadowRoot!.querySelector<HTMLButtonElement>("button")!.click()
    await ribbon.updateComplete
    const menu = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    await menu.updateComplete
    expect(menu.groups[0].buttons.map(button => typeof button === "string" ? button : button.label)).not.toContain("Upload")
    configureCloudStorage(host)
    await editor.updateComplete
    await ribbon.updateComplete
    expect(menu.groups[0].buttons.slice(-3)).toEqual([{label: "Upload", icon: "Upload"}, {label: "Download", icon: "Download", submenu: [
      {label: "HTML (.html)", action: "download:html", icon: "HTML"}, {label: "Offline HTML (.offline.html)", action: "download:offline", icon: "OfflineHTML"},
    ]}, "Print"])
    const labels = menu.groups[0].buttons.map(button => typeof button === "string" ? button : button.label)
    expect(labels.indexOf("Save as")).toBe(labels.indexOf("Save") + 1)
    const reload = vi.spyOn(host, "reloadDocument").mockResolvedValue(undefined)
    host.backendDocumentId = "old-cloud-file"
    vi.stubGlobal("showOpenFilePicker", undefined)
    host.handleRibbonButtonClick(new CustomEvent("ribbon-button-click", {detail: {label: "Upload"}}))
    const input = editor.shadowRoot!.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, "files", {value: [new File(["<p>Upload</p>"], "Uploaded.html")]})
    input.dispatchEvent(new Event("change"))
    await vi.waitFor(() => expect(host.fileOperationActive).toBe(false))
    expect(reload).toHaveBeenCalledWith("<p>Upload</p>", false, null, true, {discardRecovery: false, beforeSwitch: expect.any(Function)})
    expect(host.settings.activeCloudServiceId).toBe("test-cloud")
    expect(host.backendDocumentId).toBeNull()
  })

  it("opens an HTML file and associates its handle with the document", async () => {
    const {editor} = await mountEditor()
    const file = new File(["<!DOCTYPE html><html><body><p>Opened</p></body></html>"], "opened.html", {type: "text/html"})
    const handle = {name: "opened.html", getFile: vi.fn().mockResolvedValue(file), createWritable: vi.fn()}
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([handle]))
    const reload = vi.spyOn(editor as any, "reloadDocument").mockResolvedValue(undefined)

    await (editor as any).openDocument()

    expect(reload).toHaveBeenCalledWith(expect.stringContaining("<p>Opened</p>"), false, expect.stringMatching(/^local:/), true, {discardRecovery: false, beforeSwitch: expect.any(Function)})
    expect((editor as any).fileHandle).toBe(handle)
    expect((editor as any).fileName).toBe("opened")
    expect((editor as any).fileDirty).toBe(false)
  })

  it("preserves authored formatting and image filters when reopening HTML files", async () => {
    const {editor} = await mountEditor()
    const marks = excludedMarkNames.map(name => `<${name}><b>${name}</b><!--keep--></${name}>`).join("")
    const body = '<p style="font-size: 24px; color: navy">Whole paragraph <span style="font-family: Georgia, serif; font-size: 32px; color: red; background-color: yellow">styled <b>text</b></span> plain</p>'
      + '<figure style="filter: grayscale(1)"><picture><img src="data:image/png;base64,AQID" style="filter: sepia(1) contrast(2)"></picture><figcaption>Caption</figcaption></figure>'
      + `<p>${marks}<ruby><rb>漢</rb><rp>(</rp><rt>かん</rt><rp>)</rp><rtc><rt>character</rt></rtc></ruby></p>`
      + '<test-widget custom="keep"><span style="color: green">widget</span></test-widget><template><span style="color: blue">template</span></template>'
      + '<svg xmlns="http://www.w3.org/2000/svg"><text><tspan fill="purple">SVG</tspan></text></svg>'
    const file = new File([`<!DOCTYPE html><html lang="de"><head><title>Imported</title></head><body>${body}</body></html>`], "imported.html", {type: "text/html"})
    const handle = {name: "imported.html", getFile: vi.fn().mockResolvedValue(file)}
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([handle]))
    vi.spyOn(editor as any, "waitForEditorWindow").mockResolvedValue(undefined)

    await (editor as any).openDocument()

    const source = (editor as any).frameDocumentHTML as string
    const parsed = new DOMParser().parseFromString(source, "text/html")
    expect(source).toContain("<!DOCTYPE html>")
    expect(parsed.documentElement.lang).toBe("de")
    expect(parsed.title).toBe("Imported")
    const expected = new DOMParser().parseFromString(body, "text/html")
    expect(parsed.body.innerHTML).toBe(expected.body.innerHTML)
    expect((editor as any).fileHandle).toBe(handle)

    // Repeated opens must not progressively discard markup or its attributes.
    await (editor as any).reloadDocument(source)
    const reopened = new DOMParser().parseFromString((editor as any).frameDocumentHTML, "text/html")
    expect(reopened.body.innerHTML).toBe(expected.body.innerHTML)
  })

  it("opens documents from the development backend when logged in", async () => {
    const {editor} = await mountEditor()
    const backend = {
      session: documentsSession,
      listDocuments: vi.fn().mockResolvedValue([{id: "doc-1", title: "Server lesson", format: "html", updatedAt: "2026-09-10T12:00:00Z"}]),
      getDocument: vi.fn().mockResolvedValue({
        id: "doc-1",
        title: "Server lesson",
        content: "<!DOCTYPE html><html><body><p>From server</p></body></html>",
        format: "html",
      }),
    }
    ;(editor as any).backendClient = backend
    ;(editor as any).storageLocation = "development-server"
    configureCloudStorage(editor as any)
    const reload = vi.spyOn(editor as any, "reloadDocument").mockResolvedValue(undefined)

    await (editor as any).openDocument()

    expect(backend.getDocument).not.toHaveBeenCalled()
    const menu = editor.shadowRoot!.querySelector<OpenDocumentMenu>("open-document-menu")!
    await menu.updateComplete
    expect(menu.shadowRoot!.querySelector("dialog")!.open).toBe(true)
    menu.shadowRoot!.querySelector<HTMLButtonElement>(".open")!.click()
    await vi.waitFor(() => expect((editor as any).fileName).toBe("Server lesson"))
    expect(menu.shadowRoot!.querySelector("dialog")!.open).toBe(false)
    expect(backend.getDocument).toHaveBeenCalledWith("doc-1")
    expect(reload).toHaveBeenCalledWith(expect.stringContaining("From server"), false, null, true, {discardRecovery: false, beforeSwitch: expect.any(Function)})
    expect((editor as any).backendDocumentId).toBe("doc-1")
    expect((editor as any).fileName).toBe("Server lesson")
  })

  it("refreshes saved documents on each opening, with newest first and retry after failure", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const older = {id: "older", title: "Older", format: "html", updatedAt: "2026-09-01T12:00:00Z"}
    const newer = {id: "newer", title: "Newer", format: "html", updatedAt: "2026-09-10T12:00:00Z"}
    const listDocuments = vi.fn().mockRejectedValueOnce(new Error("Server unavailable"))
      .mockResolvedValueOnce([older, newer]).mockResolvedValueOnce([])
    host.backendClient = {session: documentsSession, listDocuments}
    host.storageLocation = "development-server"
    configureCloudStorage(host)
    host.fileDirty = true
    const confirm = vi.fn()
    vi.stubGlobal("confirm", confirm)
    await host.openDocument()
    expect(confirm).not.toHaveBeenCalled()
    expect(host.documentsError).toBe("Server unavailable")
    const menu = editor.shadowRoot!.querySelector<OpenDocumentMenu>("open-document-menu")!
    menu.dispatchEvent(new CustomEvent("documents-retry"))
    await vi.waitFor(() => expect(host.savedDocuments).toEqual([newer, older]))
    expect(host.documentsError).toBe("")
    menu.close()
    await host.openDocument()
    expect(host.savedDocuments).toEqual([])
  })

  it("restores a local deep link on startup from its retained handle, without a picker", async () => {
    history.replaceState({previous: true}, "", "/?other=keep&open=local%3Astored#anchor")
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({...defaultAppSettings, defaultLayout: "canvas"}))
    const file = new File(["<p>Linked local document</p>"], "Linked.html")
    const handle = {name: file.name, getFile: vi.fn().mockResolvedValue(file), createWritable: vi.fn(), queryPermission: vi.fn().mockResolvedValue("granted")}
    vi.spyOn(recentDocumentStorage, "readLocalDocumentReference").mockResolvedValue({id: "stored", title: file.name, openedAt: 1, kind: "local", handle})
    const picker = vi.fn()
    vi.stubGlobal("showOpenFilePicker", picker)
    let reload!: ReturnType<typeof vi.spyOn>
    const {editor} = await mountEditor(editor => {
      const host = editor as any
      reload = vi.spyOn(host, "reloadDocument").mockResolvedValue(undefined)
      vi.spyOn(host.localPackageManager, "restore").mockImplementation(async () => {
        host.frameRevision++
        return []
      })
    })
    await vi.waitFor(() => expect((editor as any).fileHandle).toBe(handle))
    await vi.waitFor(() => expect((editor as any).fileOperationActive).toBe(false))
    expect(reload).toHaveBeenCalledWith("<p>Linked local document</p>", false, "local:stored", true, {discardRecovery: false, beforeSwitch: expect.any(Function)})
    expect(picker).not.toHaveBeenCalled()
    expect(new URL(location.href).searchParams.get("open")).toBe("local:stored")
    expect(new URL(location.href).searchParams.get("other")).toBe("keep")
    expect(location.hash).toBe("#anchor")
    expect(history.state).toEqual({previous: true})
  })

  it.each([null, "local:newer"])("does not restore a delayed startup link after another document replaces it (%s)", async replacement => {
    const {editor} = await mountEditor()
    const host = editor as any
    history.replaceState({}, "", "/?open=local%3Astored")
    const opened = vi.spyOn(host, "performOpenDocument").mockResolvedValue(undefined)
    let release!: () => void
    const ready = new Promise<void>(resolve => {release = resolve})
    const restoring = host.restoreLinkedDocument("local:stored", ready)
    host.frameRevision++
    host.updateDocumentURL(replacement)
    release()
    await restoring
    expect(opened).not.toHaveBeenCalled()
    expect(host.fileError).toBe("")
    expect(new URL(location.href).searchParams.get("open")).toBe(replacement)
  })

  it.each(["missing", "denied"])("leaves the document unchanged for an inaccessible local deep link: %s", async reason => {
    const {editor} = await mountEditor()
    const host = editor as any
    const handle = {name: "Missing.html", getFile: vi.fn(), createWritable: vi.fn(), queryPermission: vi.fn().mockResolvedValue("denied")}
    vi.spyOn(recentDocumentStorage, "readLocalDocumentReference").mockResolvedValue(reason === "missing" ? null : {id: "missing", title: handle.name, openedAt: 1, kind: "local", handle})
    const reload = vi.spyOn(host, "reloadDocument").mockResolvedValue(undefined)
    await host.restoreLinkedDocument("local:missing")
    expect(reload).not.toHaveBeenCalled()
    expect(handle.getFile).not.toHaveBeenCalled()
    expect(host.fileHandle).toBeNull()
    expect(host.fileOperationActive).toBe(false)
    expect(host.fileError).toContain(reason === "missing" ? "not stored in this browser" : "no longer has access")
  })

  it("opens a cloud deep link from its exact endpoint and id without relying on recent history", async () => {
    const base = "http://localhost:5678/nested/api"
    const reference = `${base}/documents/folder%2Flesson`
    history.replaceState({}, "", `/?open=${encodeURIComponent(reference)}`)
    const getDocument = vi.fn().mockResolvedValue({id: "folder/lesson", title: "Linked lesson", content: "<p>Cloud document</p>", format: "html"})
    let login!: ReturnType<typeof vi.spyOn>
    let reload!: ReturnType<typeof vi.spyOn>
    const {editor} = await mountEditor(editor => {
      const host = editor as any
      login = vi.spyOn(host, "loginToBackend").mockImplementation(async () => {
        host.backendSession = {apiBaseUrl: base, user: {id: "ada"}}
        host.backendClient = {apiBaseUrl: base, getDocument}
      })
      reload = vi.spyOn(host, "reloadDocument").mockResolvedValue(undefined)
    })
    await vi.waitFor(() => expect((editor as any).backendDocumentId).toBe("folder/lesson"))
    await vi.waitFor(() => expect((editor as any).fileOperationActive).toBe(false))
    expect(login).toHaveBeenCalledWith(base)
    expect(getDocument).toHaveBeenCalledWith("folder/lesson")
    expect(reload).toHaveBeenCalledWith("<p>Cloud document</p>", false, reference, true, {discardRecovery: false, beforeSwitch: expect.any(Function)})
    expect(new URL(location.href).searchParams.get("open")).toBe(reference)
  })

  it("updates cloud links after Save As and retains their ids on subsequent saves", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const saved = {id: "folder/new document", title: "Saved", format: "html", createdAt: "2026-10-03", updatedAt: "2026-10-03"}
    const client = {session: documentsSession, listDocuments: vi.fn().mockResolvedValue([]), apiBaseUrl: "http://localhost:1234/api", createDocument: vi.fn().mockResolvedValue(saved), updateDocument: vi.fn().mockResolvedValue(saved)}
    host.backendClient = client
    host.storageLocation = "development-server"
    configureCloudStorage(host)
    host.backendDocumentId = "previous"
    host.updateDocumentSettings({proofreadingEnabled: true, commentHighlighting: false})
    mockSaveSnapshot(editor, "<p>Saved content</p>")
    history.replaceState({}, "", "/?other=keep&open=local%3Aprevious")
    await host.saveDocument(true)
    editor.shadowRoot!.querySelector("open-document-menu")!.dispatchEvent(new CustomEvent("document-save", {detail: {name: "Saved.html"}}))
    await vi.waitFor(() => expect(host.backendDocumentId).toBe(saved.id))
    const reference = "http://localhost:1234/api/documents/folder%2Fnew%20document"
    expect(new URL(location.href).searchParams.get("open")).toBe(reference)
    expect(client.createDocument).toHaveBeenCalledOnce()
    expect(loadDocumentSettings(reference)).toEqual({proofreadingEnabled: true, commentHighlighting: false})
    await host.saveDocument()
    expect(client.updateDocument).toHaveBeenCalledWith(saved.id, expect.objectContaining({content: "<p>Saved content</p>"}))
    expect(new URL(location.href).searchParams.get("open")).toBe(reference)
    expect(new URL(location.href).searchParams.get("other")).toBe("keep")
  })

  it("reports failed cloud links without changing the document or linking a different endpoint", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const reload = vi.spyOn(host, "reloadDocument").mockResolvedValue(undefined)
    const login = vi.spyOn(host, "loginToBackend").mockResolvedValue(undefined)
    // The service does not answer, so there is no sign-in to offer either.
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"))
    host.backendClient = {apiBaseUrl: "http://localhost:1234/api", getDocument: vi.fn().mockRejectedValue(new Error("Document not found"))}
    await host.restoreLinkedDocument("http://localhost:5678/api/documents/missing")
    expect(host.backendClient.getDocument).not.toHaveBeenCalled()
    expect(login).toHaveBeenCalledWith("http://localhost:5678/api")
    expect(host.fileError).toContain("Could not connect")
    await host.restoreLinkedDocument("http://localhost:1234/api/documents/missing")
    expect(host.fileError).toBe("Document not found")
    expect(reload).not.toHaveBeenCalled()
    await host.restoreLinkedDocument("javascript:alert(1)")
    expect(host.fileError).toBe("The document link is invalid.")
  })

  describe("a cloud link WebWriter is not signed in to", () => {
    const base = "http://localhost:3000/api"
    const oidc = {issuer: "http://localhost:8080/realms/edumix", clientId: "webwriter"}
    const cloudSession = {kind: "webwriter-cloud-service", version: 1, authentication: "bearer", oidc, apiBaseUrl: base,
      collaborationUrl: "ws://localhost:3000", adminUrl: "http://localhost:3000/admin", capabilities: ["documents"], user: null}

    const prepare = async () => {
      const {editor} = await mountEditor()
      const host = editor as any
      vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
        new Response(JSON.stringify(cloudSession), {headers: {"Content-Type": "application/json"}}))
      const getDocument = vi.fn().mockResolvedValue({id: "d1", title: "Material", content: "<p>Aus edumix</p>", format: "html"})
      // Connects only once a service for the link holds a token.
      vi.spyOn(host, "loginToBackend").mockImplementation(async () => {
        if(!host.settings.cloudServices.some((service: {url: string, accessToken?: string}) => service.url === base && service.accessToken)) return
        host.backendSession = {apiBaseUrl: base, user: {id: "ada"}}
        host.backendClient = {apiBaseUrl: base, getDocument}
      })
      vi.spyOn(host, "reloadDocument").mockResolvedValue(undefined)
      const close = vi.fn()
      host.cloudSignIn = {open: vi.fn(() => close), start: vi.fn().mockResolvedValue({accessToken: "kc-token", expiresAt: Date.now() + 60_000})}
      history.replaceState({}, "", `/?open=${encodeURIComponent(`${base}/documents/d1`)}`)
      const restoring: Promise<void> = host.restoreLinkedDocument(`${base}/documents/d1`)
      await vi.waitFor(() => expect(editor.shadowRoot!.querySelector(".linked-sign-in")).not.toBeNull())
      const prompt = editor.shadowRoot!.querySelector(".linked-sign-in")!
      return {editor, host, getDocument, restoring, prompt, buttons: [...prompt.querySelectorAll("button")]}
    }

    it("asks to sign in on the service's identity provider and opens the document once signed in", async () => {
      const {host, getDocument, restoring, prompt, buttons} = await prepare()
      expect(prompt.textContent).toContain("Sign in to localhost:8080 to open this document")
      buttons[0].click()
      await restoring
      expect(host.cloudSignIn.open).toHaveBeenCalledOnce()
      expect(host.cloudSignIn.start).toHaveBeenCalledWith(expect.objectContaining({url: base, oidc}))
      const service = host.settings.cloudServices.find((value: {url: string}) => value.url === base)
      expect(service).toMatchObject({accessToken: "kc-token", oidc})
      expect(host.settings.activeCloudServiceId).toBe(service.id)
      expect(getDocument).toHaveBeenCalledWith("d1")
      expect(host.linkedSignIn).toBeNull()
      expect(host.fileError).toBe("")
    })

    it("keeps asking after a blocked window and reports the link as before when declined", async () => {
      const {host, getDocument, restoring, prompt, buttons} = await prepare()
      host.cloudSignIn.start.mockRejectedValueOnce(new Error("Attempted to navigate on a disposed window"))
      buttons[0].click()
      await vi.waitFor(() => expect(prompt.textContent).toContain("Allow pop-ups for WebWriter"))
      expect(host.linkedSignIn).not.toBeNull()
      buttons[1].click()
      await restoring
      expect(host.fileError).toContain("Could not connect")
      expect(getDocument).not.toHaveBeenCalled()
      expect(host.settings.cloudServices.some((value: {accessToken?: string}) => value.accessToken === "kc-token")).toBe(false)
    })
  })

  it("retains the previous document link on a cancelled switch and clears it for a new document", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    history.replaceState({}, "", "/?open=local%3Aoriginal&other=keep")
    host.fileDirty = true
    const confirm = vi.fn().mockReturnValue(false)
    vi.stubGlobal("confirm", confirm)
    const reload = vi.spyOn(host, "reloadDocument").mockResolvedValue(undefined)
    await host.newDocument("document")
    expect(reload).not.toHaveBeenCalled()
    expect(new URL(location.href).searchParams.get("open")).toBe("local:original")
    confirm.mockReturnValue(true)
    await host.newDocument("document")
    expect(new URL(location.href).searchParams.has("open")).toBe(false)
    expect(new URL(location.href).searchParams.get("other")).toBe("keep")
  })

  it("keeps the size warning dismissed until a new editor is loaded", async () => {
    const {editor} = await mountEditor()
    const warning = editor.shadowRoot!.querySelector<HTMLElement>(".size-warning")!
    expect(warning.textContent).toContain("WebWriter may not work correctly at this size.")
    warning.querySelector<HTMLButtonElement>("button")!.click()
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".size-warning")).toBeNull()
    editor.requestUpdate()
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".size-warning")).toBeNull()
    // Happy DOM cannot resolve a focused iframe from another editor's shadow root.
    document.body.focus()
    const {editor: reloaded} = await mountEditor()
    expect(reloaded.shadowRoot!.querySelector(".size-warning")).not.toBeNull()
  })

  it.each([
    ["Macintosh; Intel Mac OS X 10_15_7", "Version/17.6 Safari/605.1.15", true],
    ["Macintosh; Intel Mac OS X 10_15_7", "Version/18.6 Safari/605.1.15", true],
    ["iPhone; CPU iPhone OS 18_6 like Mac OS X", "Version/18.6 Mobile/15E148 Safari/604.1", true],
    ["iPad; CPU OS 18_6 like Mac OS X", "Version/18.6 Mobile/15E148 Safari/604.1", true],
    ["Macintosh; Intel Mac OS X 10_15_7", "Version/26.0 Safari/605.1.15", false],
    ["iPhone; CPU iPhone OS 26_1 like Mac OS X", "Version/26.1 Mobile/15E148 Safari/604.1", false],
    ["Macintosh; Intel Mac OS X 10_15_7", "Version/27.0 Safari/605.1.15", false],
    ["Macintosh; Intel Mac OS X 10_15_7", "Chrome/130.0.0.0 Safari/537.36", false],
    ["iPhone; CPU iPhone OS 18_6 like Mac OS X", "CriOS/130.0.0.0 Mobile/15E148 Safari/604.1", false],
    ["iPhone; CPU iPhone OS 18_6 like Mac OS X", "FxiOS/130.0 Mobile/15E148 Safari/605.1.15", false],
    ["iPhone; CPU iPhone OS 18_6 like Mac OS X", "Version/18.6 EdgiOS/130.0 Mobile/15E148 Safari/605.1.15", false],
    ["iPhone; CPU iPhone OS 18_6 like Mac OS X", "Version/18.6 OPT/5.0 Mobile/15E148 Safari/605.1.15", false],
    ["Linux; Android 9", "Version/4.0 Safari/537.36", false],
    ["Macintosh; Intel Mac OS X 10_15_7", "Safari/605.1.15", false],
    ["Macintosh; Intel Mac OS X 10_15_7", "Version/unknown Safari/605.1.15", false],
  ])("shows the Safari warning only for outdated Safari (%s, %s)", async (platform, browser, visible) => {
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(`Mozilla/5.0 (${platform}) AppleWebKit/605.1.15 (KHTML, like Gecko) ${browser}`)
    const {editor} = await mountEditor()
    const warning = editor.shadowRoot!.querySelector(".safari-warning")
    expect(Boolean(warning)).toBe(visible)
    if(visible) {
      expect(warning!.getAttribute("role")).toBe("status")
      expect(warning!.textContent).toContain("WebWriter may not work correctly in this outdated version of Safari.")
      expect(warning!.parentElement).toBe(editor.shadowRoot!.querySelector(".size-warning")!.parentElement)
      expect(warning!.nextElementSibling?.localName).toBe("app-ribbon")
    }
  })

  it("dismisses the Safari warning independently until a new editor is loaded", async () => {
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue("Version/18.6 Safari/605.1.15")
    const {editor} = await mountEditor()
    editor.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Dismiss size warning"]')!.click()
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".safari-warning")).not.toBeNull()
    editor.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Dismiss Safari warning"]')!.click()
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".safari-warning")).toBeNull()
    editor.requestUpdate()
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".safari-warning")).toBeNull()
    // Happy DOM cannot resolve a focused iframe from another editor's shadow root.
    document.body.focus()
    const {editor: reloaded} = await mountEditor()
    expect(reloaded.shadowRoot!.querySelector(".safari-warning")).not.toBeNull()
    reloaded.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Dismiss Safari warning"]')!.click()
    await reloaded.updateComplete
    expect(reloaded.shadowRoot!.querySelector(".size-warning")).not.toBeNull()
  })

  it("shows only accessible recently opened documents beside Layouts and in the Open submenu", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    await host.recentDocumentsReady
    host.backendSession = {apiBaseUrl: "https://storage.example/api", user: {id: "ada"}}
    const documents = Array.from({length: 12}, (_, index) => ({id: `doc-${index}`, title: `Lesson ${index}`, format: "html", updatedAt: "2026-09-10T12:00:00Z"}))
    host.backendClient = {session: documentsSession, listDocuments: vi.fn().mockResolvedValue(documents.slice())}
    host.savedDocuments = documents
    host.recentDocuments = documents.map((document, index) => ({id: `recent-${index}`, title: document.title, openedAt: 100 - index, kind: "backend", documentId: document.id, apiBaseUrl: host.backendSession.apiBaseUrl, userId: "ada"}))
    await host.refreshRecentDocuments()
    await editor.updateComplete
    const nav = editor.shadowRoot!.querySelector<HTMLElement>(".document-layouts-documents")!
    const entries = [...nav.querySelectorAll<HTMLButtonElement>(".document-layout-document")]
    expect(entries.map(button => button.title)).toEqual(documents.slice(0, 10).map(document => document.title))
    expect(nav.previousElementSibling?.classList.contains("document-layout-cards")).toBe(true)
    expect(getComputedStyle(nav).position).toBe("relative")
    expect(getComputedStyle(nav.querySelector("ul")!).position).toBe("absolute")
    expect(getComputedStyle(nav.querySelector("ul")!).overflowY).toBe("auto")
    expect(editor.shadowRoot!.querySelector("#recent-documents-title .recent-documents-full-title")?.textContent).toBe("Recently opened")
    expect(editor.shadowRoot!.querySelector("#recent-documents-title .recent-documents-short-title")?.textContent).toBe("Recent")
    expect(nav.querySelector("h2")).toBeNull()
    expect(getComputedStyle(nav.querySelector("li:last-child")!).gridColumn).not.toBe("1 / -1")
    expect(editor.shadowRoot!.querySelector(".document-layouts-combined-title")?.textContent).toBe("Layouts & Recently opened")
    expect(editor.shadowRoot!.querySelectorAll(".document-layout-cards .layout-preset-icon svg")).toHaveLength(4)
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    await ribbon.updateComplete
    expect(ribbon.recentDocuments.map(document => document.title)).toEqual(entries.map(button => button.title))
    const open = vi.spyOn(host, "openBackendDocument").mockResolvedValue(undefined)
    entries[0].click()
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith("doc-0"))
    const recentDocuments = host.recentDocuments
    host.recentDocuments = recentDocuments.slice(0, 1)
    await editor.updateComplete
    expect(getComputedStyle(nav.querySelector("li")!).gridColumn).toBe("1 / -1")
    host.recentDocuments = recentDocuments
    await editor.updateComplete
    host.fileOperationActive = true
    await editor.updateComplete
    expect([...nav.querySelectorAll<HTMLButtonElement>("button")].every(button => button.disabled)).toBe(true)
    host.backendSession = {...host.backendSession, user: {id: "grace"}}
    await editor.updateComplete
    await ribbon.updateComplete
    expect(ribbon.recentDocuments).toEqual([])
    expect(nav.textContent).toContain("No recently opened documents")
    host.backendSession = null
    await editor.updateComplete
    expect(nav.querySelector(".document-layout-document")).toBeNull()
  })

  it("does not show unopened saved documents or deleted cloud documents as recent", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    await host.recentDocumentsReady
    host.backendSession = {apiBaseUrl: "https://storage.example/api", user: {id: "ada"}}
    host.backendClient = {}
    host.savedDocuments = [{id: "unopened", title: "Unopened", format: "html", updatedAt: "2026-09-10T12:00:00Z"}]
    host.recentDocuments = [{id: "recent", title: "Deleted", openedAt: 1, kind: "backend", documentId: "deleted", apiBaseUrl: host.backendSession.apiBaseUrl, userId: "ada"}]
    await host.refreshRecentDocuments()
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".document-layouts-documents")!.textContent).toContain("No recently opened documents")
  })

  it("remembers successful local opens, reopens stored handles and hides revoked access", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const file = new File(["<p>Local lesson</p>"], "Lesson.html", {type: "text/html"})
    const handle = {name: file.name, getFile: vi.fn().mockResolvedValue(file), createWritable: vi.fn(), queryPermission: vi.fn().mockResolvedValue("granted")}
    const picker = vi.fn().mockResolvedValue([handle])
    vi.stubGlobal("showOpenFilePicker", picker)
    const reload = vi.spyOn(host, "reloadDocument").mockResolvedValue(undefined)
    await host.openDocument()
    expect(host.recentDocuments).toHaveLength(1)
    expect(host.recentDocuments[0]).toMatchObject({kind: "local", title: "Lesson.html", handle})
    const reference = new URL(location.href).searchParams.get("open")
    expect(reference).toBe(`local:${host.recentDocuments[0].id}`)
    host.storageLocation = "development-server"
    configureCloudStorage(host)
    await editor.updateComplete
    editor.shadowRoot!.querySelector<HTMLButtonElement>(".document-layout-document")!.click()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(host.fileOperationActive).toBe(false))
    expect(picker).toHaveBeenCalledOnce()
    expect(host.recentDocuments).toHaveLength(1)
    expect(new URL(location.href).searchParams.get("open")).toBe(reference)
    expect(host.storageLocation).toBe("local")
    handle.queryPermission.mockResolvedValue("denied")
    await host.refreshRecentDocuments()
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".document-layout-document")).toBeNull()
    expect(editor.shadowRoot!.querySelector(".document-layouts-documents")!.textContent).toContain("No recently opened documents")
  })

  it("records cloud opens for their account and orders history by successful opening", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    await host.recentDocumentsReady
    host.backendSession = {apiBaseUrl: "https://storage.example/api", user: {id: "ada"}}
    host.backendClient = {getDocument: vi.fn().mockImplementation(async id => ({id, title: id, content: "<p>Cloud</p>", format: "html"}))}
    host.savedDocuments = ["first", "second"].map(id => ({id, title: id, format: "html", updatedAt: "2026-09-10T12:00:00Z"}))
    vi.spyOn(host, "reloadDocument").mockResolvedValue(undefined)
    await host.openBackendDocument("first")
    expect(host.storageLocation).toBe("development-server")
    await host.openBackendDocument("second")
    await host.openBackendDocument("first")
    expect(host.recentDocuments.map((document: {title: string}) => document.title)).toEqual(["first", "second"])
    expect(host.recentDocuments[0]).toMatchObject({kind: "backend", apiBaseUrl: "https://storage.example/api", userId: "ada"})
    host.backendClient = null
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".document-layout-document")).toBeNull()
  })

  it("does not add cancelled or failed local opens to recent history", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const picker = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{name: "Missing.html", getFile: vi.fn().mockRejectedValue(new Error("File not found"))}])
    vi.stubGlobal("showOpenFilePicker", picker)
    await host.openDocument()
    expect(host.recentDocuments).toEqual([])
    await host.openDocument()
    expect(host.recentDocuments).toEqual([])
    expect(host.fileError).toBe("File not found")
  })

  it("restores stored recent file handles after reload without restoring document contents", async () => {
    const file = new File(["<p>Saved file</p>"], "Lesson.html", {type: "text/html"})
    const handle = {name: file.name, getFile: vi.fn().mockResolvedValue(file), createWritable: vi.fn(), queryPermission: vi.fn().mockResolvedValue("granted")}
    vi.spyOn(recentDocumentStorage, "readRecentDocuments").mockResolvedValue([{id: "stored", title: file.name, openedAt: 1, kind: "local", handle}])
    const {editor} = await mountEditor()
    const host = editor as any
    await host.recentDocumentsReady
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector('.document-layout-document')?.getAttribute("title")).toBe("Lesson.html")
    expect(host.frameDocumentHTML).toBeNull()
    expect(host.fileHandle).toBeNull()
    handle.queryPermission.mockResolvedValue("prompt")
    const {editor: restored} = await mountEditor()
    await (restored as any).recentDocumentsReady
    await restored.updateComplete
    expect(restored.shadowRoot!.querySelector('.document-layout-document')).toBeNull()
  })

  it.each([true, false])("deletes saved documents without opening them (current: %s)", async current => {
    const {editor} = await mountEditor()
    const host = editor as any
    const summary = {id: "doc-1", title: "Lesson", format: "html", updatedAt: "2026-09-10T12:00:00Z"}
    const backend = {session: documentsSession, listDocuments: vi.fn().mockResolvedValue([summary]), deleteDocument: vi.fn().mockResolvedValue(undefined), getDocument: vi.fn()}
    host.backendClient = backend
    host.storageLocation = "development-server"
    configureCloudStorage(host)
    host.backendDocumentId = current ? "doc-1" : "other"
    host.fileDirty = false
    const reload = vi.spyOn(host, "reloadDocument")
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true))
    await host.openDocument()
    editor.shadowRoot!.querySelector("open-document-menu")!.dispatchEvent(new CustomEvent("document-delete", {detail: {id: "doc-1"}}))
    await vi.waitFor(() => expect(host.savedDocuments).toEqual([]))
    expect(backend.deleteDocument).toHaveBeenCalledWith("doc-1")
    expect(backend.getDocument).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
    expect(host.backendDocumentId).toBe(current ? null : "other")
    expect(host.fileDirty).toBe(current)
  })

  it("keeps a saved document listed when deletion is cancelled or fails", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const summary = {id: "doc-1", title: "Lesson", format: "html", updatedAt: "2026-09-10T12:00:00Z"}
    const backend = {session: documentsSession, listDocuments: vi.fn().mockResolvedValue([summary]), deleteDocument: vi.fn().mockRejectedValue(new Error("Delete failed"))}
    host.backendClient = backend
    host.storageLocation = "development-server"
    configureCloudStorage(host)
    await host.openDocument()
    const menu = editor.shadowRoot!.querySelector("open-document-menu")!
    const confirm = vi.fn()
    vi.stubGlobal("confirm", confirm)
    confirm.mockReturnValue(false)
    menu.dispatchEvent(new CustomEvent("document-delete", {detail: {id: "doc-1"}}))
    expect(backend.deleteDocument).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    menu.dispatchEvent(new CustomEvent("document-delete", {detail: {id: "doc-1"}}))
    await vi.waitFor(() => expect(host.documentsError).toBe("Delete failed"))
    expect(host.savedDocuments).toEqual([summary])
    expect(host.fileOperationActive).toBe(false)
  })

  it("checks discard only on selection and preserves concurrent edits while opening saved documents", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    let finish!: (value: unknown) => void
    const getDocument = vi.fn(() => new Promise(resolve => { finish = resolve }))
    host.backendClient = {session: documentsSession, listDocuments: vi.fn().mockResolvedValue([{id: "doc-1", title: "Lesson", format: "html", updatedAt: "2026-09-10T12:00:00Z"}]), getDocument}
    host.storageLocation = "development-server"
    configureCloudStorage(host)
    host.fileDirty = true
    const confirm = vi.fn()
    vi.stubGlobal("confirm", confirm)
    confirm.mockReturnValue(false)
    const reload = vi.spyOn(host, "reloadDocument").mockResolvedValue(undefined)
    await host.openDocument()
    const menu = editor.shadowRoot!.querySelector("open-document-menu")!
    menu.dispatchEvent(new CustomEvent("document-open", {detail: {id: "doc-1"}}))
    await vi.waitFor(() => expect(host.fileOperationActive).toBe(false))
    expect(getDocument).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    menu.dispatchEvent(new CustomEvent("document-open", {detail: {id: "doc-1"}}))
    menu.dispatchEvent(new CustomEvent("document-open", {detail: {id: "doc-1"}}))
    expect(getDocument).toHaveBeenCalledTimes(1)
    host.documentChangeSequence++
    finish({id: "doc-1", content: "<p>Saved</p>"})
    await vi.waitFor(() => expect(host.documentsError).toContain("changed while opening"))
    expect(reload).not.toHaveBeenCalled()
    expect(host.fileDirty).toBe(true)
  })

  it("saves documents through the development backend by default after login", async () => {
    const {editor} = await mountEditor()
    const saved = {
      id: "doc-2",
      title: "Lesson",
      content: "<!DOCTYPE html><html><body><p>Saved remotely</p></body></html>",
      format: "html",
    }
    const backend = {session: documentsSession, listDocuments: vi.fn().mockResolvedValue([]), createDocument: vi.fn().mockResolvedValue(saved), updateDocument: vi.fn()}
    ;(editor as any).backendClient = backend
    ;(editor as any).storageLocation = "development-server"
    configureCloudStorage(editor as any)
    ;(editor as any).fileName = "Lesson"
    ;(editor as any).fileDirty = true
    mockSaveSnapshot(editor, saved.content)

    await (editor as any).saveDocument()

    expect(backend.createDocument).not.toHaveBeenCalled()
    const menu = editor.shadowRoot!.querySelector<OpenDocumentMenu>("open-document-menu")!
    expect(menu.mode).toBe("save")
    menu.dispatchEvent(new CustomEvent("document-save", {detail: {name: "Lesson.html"}}))
    await vi.waitFor(() => expect((editor as any).backendDocumentId).toBe("doc-2"))

    expect(backend.createDocument).toHaveBeenCalledWith({
      title: "Lesson",
      content: saved.content,
      format: "html",
    })
    expect((editor as any).backendDocumentId).toBe("doc-2")
    expect((editor as any).fileDirty).toBe(false)
    expect((editor as any).savedDocuments.map((document: {id: string}) => document.id)).toEqual(["doc-2"])
  })

  it("selects the offline format through Save as and suggests its compound extension", async () => {
    const {editor} = await mountEditor()
    const handle = {
      name: "lesson.offline.html",
      getFile: vi.fn(),
      createWritable: vi.fn().mockResolvedValue({
        write: vi.fn().mockResolvedValue(undefined),
        close: vi.fn().mockResolvedValue(undefined),
      }),
    }
    const picker = vi.fn().mockResolvedValue(handle)
    vi.stubGlobal("showSaveFilePicker", picker)
    const execute = mockSaveSnapshot(editor, "<html></html>")

    await (editor as any).saveDocument(true, "offline")

    expect(picker).toHaveBeenCalledWith(expect.objectContaining({
      types: [
        {description: "HTML document (.html)", accept: {"text/html": [".html", ".htm"]}},
        {description: "Offline HTML document (.offline.html)", accept: {"text/html": [".offline.html"]}},
      ],
    }))
    expect(picker.mock.calls[0][0]).not.toHaveProperty("suggestedName")
    expect(execute).toHaveBeenCalledWith({type: "prepareVersionSave", offline: true})
    expect((editor as any).fileName).toBe("lesson")
    expect((editor as any).fileFormat).toBe("offline")
  })

  it("requires confirmation before replacing a dirty document with a new one", async () => {
    const {editor} = await mountEditor()
    ;(editor as any).fileDirty = true
    const confirm = vi.fn().mockReturnValue(false)
    Object.defineProperty(window, "confirm", {configurable: true, value: confirm})
    const reload = vi.spyOn(editor as any, "reloadDocument").mockResolvedValue(undefined)

    await (editor as any).newDocument()

    expect(reload).not.toHaveBeenCalled()
    expect((editor as any).fileDirty).toBe(true)
  })

  it("prints only the iframe document", async () => {
    const {editor, editorWindow, iframe} = await mountEditor()
    const print = vi.fn()
    Object.defineProperty(editorWindow, "print", {configurable: true, value: print})

    ;(editor as any).printDocument()

    expect(print).toHaveBeenCalledTimes(1)
    expect(iframe.sandbox.contains("allow-modals")).toBe(true)
  })

  it.each(["Ctrl", "Meta", "Alt"])("prints the iframe from UI fields, widgets, and dialogs (%s)", async modifier => {
    const {editor, editorWindow, iframe} = await mountEditor()
    const host = editor as any
    host.settings = {...host.settings, shortcuts: {...host.settings.shortcuts, "document.print": `${modifier}+P`}}
    const print = vi.fn()
    Object.defineProperty(editorWindow, "print", {configurable: true, value: print})
    const outerPrint = vi.fn()
    vi.stubGlobal("print", outerPrint)
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    await ribbon.updateComplete
    const source = document.createElement("textarea")
    source.className = "html-source-input"
    source.value = "Selected source"
    const settings = document.createElement("settings-panel")
    const settingsButton = settings.appendChild(document.createElement("button"))
    editor.shadowRoot!.append(source, settings)
    const frameDocument = iframe.contentDocument!
    const input = frameDocument.body.appendChild(frameDocument.createElement("input"))
    const widget = frameDocument.body.appendChild(frameDocument.createElement("test-widget"))
    const widgetControl = widget.attachShadow({mode: "open"}).appendChild(frameDocument.createElement("button"))
    const appendix = frameDocument.body.shadowRoot ?? frameDocument.body.attachShadow({mode: "open"})
    const appendixControl = appendix.appendChild(frameDocument.createElement("input"))
    const targets = [ribbon, ribbon.shadowRoot!.querySelector<HTMLInputElement>(".ai-prompt-input")!, source,
      settingsButton, frameDocument.querySelector("p")!, input, widgetControl, appendixControl]
    const keydown = (target: EventTarget, repeat = false) => {
      const event = new KeyboardEvent("keydown", {key: "p", code: "KeyP", ctrlKey: modifier === "Ctrl",
        metaKey: modifier === "Meta", altKey: modifier === "Alt", bubbles: true, composed: true, cancelable: true, repeat})
      target.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }
    for(const target of targets) {
      expect(target).not.toBeNull()
      ;(target as HTMLElement).focus()
      if(target === source) source.select()
      keydown(target)
    }
    expect(source.selectionStart).toBe(0)
    expect(source.selectionEnd).toBe(source.value.length)
    expect(print).toHaveBeenCalledTimes(targets.length)
    keydown(source, true)
    expect(print).toHaveBeenCalledTimes(targets.length)

    const menu = editor.shadowRoot!.querySelector<OpenDocumentMenu>("open-document-menu")!
    await menu.updateComplete
    menu.shadowRoot!.querySelector("dialog")!.open = true
    keydown(menu)
    expect(print).toHaveBeenCalledTimes(targets.length + 1)
    expect(outerPrint).not.toHaveBeenCalled()

    editor.remove()
    const detached = new KeyboardEvent("keydown", {key: "p", code: "KeyP", ctrlKey: modifier === "Ctrl",
      metaKey: modifier === "Meta", altKey: modifier === "Alt", bubbles: true, cancelable: true})
    document.dispatchEvent(detached)
    expect(detached.defaultPrevented).toBe(false)
    expect(print).toHaveBeenCalledTimes(targets.length + 1)
  })

  it("routes printing from a UI field to the cross-origin editor frame", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.editorOpaque = true
    const control = vi.spyOn(host, "postFrameControl")
    const source = editor.shadowRoot!.appendChild(document.createElement("textarea"))
    const shortcut = host.settings.shortcuts["document.print"]
    const event = new KeyboardEvent("keydown", {key: "p", code: "KeyP", metaKey: shortcut.includes("Meta"),
      ctrlKey: shortcut.includes("Ctrl"), bubbles: true, composed: true, cancelable: true})

    source.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(control).toHaveBeenCalledWith("print")
  })

  it("prints the active preview document", async () => {
    const {editor, editorWindow} = await mountEditor()
    const editorPrint = vi.fn()
    const previewPrint = vi.fn()
    Object.defineProperty(editorWindow, "print", {configurable: true, value: editorPrint})
    vi.spyOn(editor as any, "postToPreview").mockImplementation((message: any) => {
      if(message.type === "preview-frame-print") previewPrint()
    })
    ;(editor as any).previewActive = true

    const source = editor.shadowRoot!.appendChild(document.createElement("textarea"))
    const shortcut = (editor as any).settings.shortcuts["document.print"]
    const event = new KeyboardEvent("keydown", {key: "p", code: "KeyP", metaKey: shortcut.includes("Meta"),
      ctrlKey: shortcut.includes("Ctrl"), bubbles: true, composed: true, cancelable: true})
    source.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(previewPrint).toHaveBeenCalledTimes(1)
    expect(editorPrint).not.toHaveBeenCalled()
  })

  it("downloads the serialized document with the current file name", async () => {
    const {editor} = await mountEditor()
    const execute = mockSaveSnapshot(editor, "<!DOCTYPE html><html><body><p>Downloaded</p></body></html>")
    vi.stubGlobal("showSaveFilePicker", undefined)
    vi.stubGlobal("prompt", vi.fn().mockReturnValue("lesson.html"))
    const createObjectURL = vi.fn().mockReturnValue("blob:test")
    const revokeObjectURL = vi.fn()
    vi.spyOn(URL, "createObjectURL").mockImplementation(createObjectURL)
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(revokeObjectURL)
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
    ;(editor as any).fileName = "lesson"

    await (editor as any).downloadDocument()

    expect(execute).toHaveBeenCalledWith({type: "prepareVersionSave", offline: false})
    expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob))
    await vi.waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith("blob:test"))
  })
})


describe("cloud service settings integration", () => {
  const service = {id: "cloud-a", type: "url" as const, url: "https://cloud.example", username: "ada", accessToken: "token"}
  const session = {
    kind: "webwriter-cloud-service", version: 1, authentication: "bearer",
    apiBaseUrl: "https://cloud.example/api", collaborationUrl: "wss://cloud.example",
    adminUrl: "https://cloud.example/admin", capabilities: ["documents"], user: {id: "ada", name: "Ada"},
  }
  const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), {status, headers: {"Content-Type": "application/json"}})

  it("gates collaboration and preview sharing on the connection, while keeping bring-your-own-key AI and local export available", async () => {
    vi.stubGlobal("fetch", vi.fn(async(url: string) => response(String(url).endsWith("/session") ? session : {documents: []})))
    const {editor} = await mountEditor()
    const host = editor as any
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    const root = ribbon.shadowRoot!
    const collaboration = root.querySelector<RibbonButton>(".file-share-action")!
    const chat = root.querySelector<HTMLButtonElement>(".ai-chat-brand-button")!
    const prompt = root.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
    const aiTab = () => toolbox.shadowRoot!.querySelector<HTMLButtonElement>('[data-tool="AI"]')!
    const providers = () => root.querySelector("ai-settings-dialog")!.shadowRoot!.querySelector<HTMLElement>(".provider-cards")!

    await collaboration.updateComplete
    const collaborationTrigger = collaboration.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
    expect(collaborationTrigger.getAttribute("aria-disabled")).toBe("true")
    expect(collaborationTrigger.title).toContain("Connect to a cloud service")
    collaborationTrigger.click()
    expect(collaborationTrigger.getAttribute("aria-expanded")).toBe("false")
    for(const control of [chat, aiTab()]) {
      expect(control.hasAttribute("aria-disabled")).toBe(false)
      expect(control.title).not.toContain("Connect to a cloud service")
    }
    expect(prompt.disabled).toBe(false)

    host.backendState = "unavailable"
    await editor.updateComplete
    await ribbon.updateComplete
    root.querySelector<RibbonTab>('ribbon-tab[label="File"]')!.shadowRoot!.querySelector<HTMLButtonElement>("button")!.click()
    await ribbon.updateComplete
    const fileMenu = root.querySelector<RibbonMenu>("#ribbon-file-menu")!
    await fileMenu.updateComplete
    fileMenu.shadowRoot!.querySelector<HTMLButtonElement>('[title="Settings"]')!.click()
    await ribbon.updateComplete
    root.querySelector<HTMLButtonElement>("#settings-tab-ai")!.click()
    await vi.waitFor(() => expect(providers()).not.toBeNull())
    expect(providers().querySelector("[inert]")).toBeNull()
    expect(providers().title).not.toContain("Connect to a cloud service")

    host.settings = {...defaultAppSettings(), cloudServices: [service], activeCloudServiceId: service.id, cloudServicesConfigured: true}
    await host.loginToBackend()
    await editor.updateComplete
    await ribbon.updateComplete
    expect(collaboration.disabled).toBe(false)
    root.querySelector<HTMLButtonElement>(".settings-close-button")!.click()

    aiTab().click()
    await vi.waitFor(() => expect(ribbon.aiChatOpen).toBe(true))
    host.handleAppSettingsChange(new CustomEvent("app-settings-change", {detail: {...host.settings, activeCloudServiceId: null}}))
    await vi.waitFor(() => expect(host.backendState).toBe("unavailable"))
    // Disconnecting the cloud leaves AI untouched: it uses the user's own key.
    expect(ribbon.aiChatOpen).toBe(true)
    expect(aiTab().hasAttribute("aria-disabled")).toBe(false)

    await host.enterPreview()
    await ribbon.updateComplete
    const share = root.querySelector<HTMLInputElement>(".live-session-switch input")!
    expect(share.disabled).toBe(true)
    expect(share.closest("label")?.title).toContain("Connect to a cloud service")
    share.click()
    expect(host.liveSession).toBeNull()
    for(const [label, method] of [["Download", "downloadDocument"], ["Print", "printDocument"]]) {
      const action = root.querySelector<RibbonButton>(`ribbon-drawer[layout="sharing-preview"] ribbon-button[label="${label}"]`)!
      expect(action.disabled).toBe(false)
      const invoke = vi.spyOn(host, method).mockImplementation(() => {})
      await action.updateComplete
      action.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.click()
      expect(invoke).toHaveBeenCalledOnce()
    }
  })

  it.each([false, true])("disconnects the document provider when changing services or selecting Local (opaque: %s)", async opaque => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const disconnect = vi.fn()
    const frameWindow = iframe.contentWindow as any
    frameWindow.editor = {doc: {disconnectCollaboration: disconnect, doc: {clientID: 1}, setUser: vi.fn()}}
    host.editorOpaque = opaque
    const control = vi.spyOn(host, "postFrameControl")
    vi.spyOn(host, "loginToBackend").mockResolvedValue(undefined)
    const services = [service, {...service, id: "cloud-b", url: "https://other.example"}]
    for(const next of ["cloud-b", null]) {
      host.settings = {...defaultAppSettings(), cloudServices: services, activeCloudServiceId: service.id}
      host.collaborationRoom = "old-room"
      host.sharedDocumentToken = "old-token"
      const body = iframe.contentDocument!.body
      const content = body.innerHTML
      host.handleAppSettingsChange(new CustomEvent("app-settings-change", {detail: {...host.settings, activeCloudServiceId: next}}))
      if(opaque) expect(control).toHaveBeenCalledWith("disconnect-collaboration")
      else expect(disconnect).toHaveBeenCalledTimes(next === null ? 2 : 1)
      expect(host.collaborationRoom).toBeNull()
      expect(host.sharedDocumentToken).toBeNull()
      expect(host.collaborationStatus).toBe("disconnected")
      expect(iframe.contentDocument!.body).toBe(body)
      expect(body.innerHTML).toBe(content)
      control.mockClear()
    }
  })

  it("uses the configured provider and saved token, and preserves the document ID after re-sign-in", async () => {
    vi.stubGlobal("fetch", vi.fn(async(url: string) => response(String(url).endsWith("/session") ? session : {documents: []})))
    const {editor} = await mountEditor()
    const host = editor as any
    host.settings = {...defaultAppSettings(), cloudServices: [service], activeCloudServiceId: service.id, cloudServicesConfigured: true}
    await host.loginToBackend()
    expect(host.backendClient.apiBaseUrl).toBe(session.apiBaseUrl)
    expect(host.backendSession.user.name).toBe("Ada")
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => (init?.headers as any)?.Authorization === "Bearer token")).toBe(true)
    host.backendDocumentId = "existing-document"
    host.handleAppSettingsChange(new CustomEvent("app-settings-change", {detail: {
      ...host.settings, cloudServices: [{...service, accessToken: "renewed-token"}],
    }}))
    await vi.waitFor(() => expect(host.backendState).toBe("connected"))
    expect(host.backendDocumentId).toBe("existing-document")
    host.handleAppSettingsChange(new CustomEvent("app-settings-change", {detail: {...host.settings, activeCloudServiceId: null}}))
    expect(host.backendClient).toBeNull()
    expect(host.backendDocumentId).toBeNull()
    await vi.waitFor(() => expect(host.backendState).toBe("unavailable"))
    expect(host.settings.activeCloudServiceId).toBeNull()
  })

  it("expires the active token on a timer and renders warnings on File and Settings", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.settings = {...defaultAppSettings(), cloudServices: [{...service, expiresAt: Date.now() + 50}], activeCloudServiceId: service.id}
    host.backendState = "connected"
    host.updateCloudExpiry()
    await vi.waitFor(() => expect(host.backendState).toBe("unavailable"))
    expect(loadAppSettings().cloudServices[0].accessToken).toBeUndefined()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    await ribbon.updateComplete
    const tab = ribbon.shadowRoot!.querySelector<RibbonTab>('ribbon-tab[label="File"]')!
    await tab.updateComplete
    expect(tab.shadowRoot!.querySelector(".warning-bubble")?.getAttribute("aria-label")).toContain("sign in")
    tab.shadowRoot!.querySelector<HTMLButtonElement>("button")!.click()
    await ribbon.updateComplete
    const menu = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    await menu.updateComplete
    expect(menu.shadowRoot!.querySelector('[data-action="Settings"] .warning-bubble')?.getAttribute("aria-label")).toContain("expired")
  })

  it("treats unauthorized document responses as expiration without persisting the token", async () => {
    vi.stubGlobal("fetch", vi.fn(async(url: string) => String(url).endsWith("/session") ? response(session) : new Response("Expired", {status: 401})))
    const {editor} = await mountEditor()
    const host = editor as any
    host.settings = {...defaultAppSettings(), cloudServices: [service], activeCloudServiceId: service.id}
    await host.loginToBackend()
    await vi.waitFor(() => expect(host.backendState).toBe("unavailable"))
    expect(host.backendClient).toBeNull()
    expect(loadAppSettings().cloudServices[0].accessToken).toBeUndefined()
    expect(host.cloudSessionWarning).toContain("expired")
  })

  it("applies the local username through the authenticated frame-control bridge", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.editorOpaque = true
    const post = vi.spyOn(host, "postFrameControl")
    host.handleAppSettingsChange(new CustomEvent("app-settings-change", {detail: {...host.settings, localUsername: "Local Ada"}}))
    expect(post).toHaveBeenCalledWith("username", {username: "Local Ada"})
  })
})

it("discovers the dev server alongside a configured cloud provider without activating it", async () => {
  const service = {id: "selected", type: "url" as const, url: "https://selected.example", username: "ada", accessToken: "token"}
  const devSession = {kind: "webwriter-dev-server", version: 1, authentication: "none",
    apiBaseUrl: "http://localhost:1234/api", collaborationUrl: "ws://localhost:1234", adminUrl: "http://localhost:1234/admin",
    user: {id: "dev", name: "Developer"}, capabilities: ["documents"]}
  const cloudSession = {...devSession, kind: "webwriter-cloud-service", authentication: "bearer",
    apiBaseUrl: `${service.url}/api`, collaborationUrl: "wss://selected.example", adminUrl: `${service.url}/admin`, user: {id: "ada", name: "Ada"}}
  vi.stubGlobal("fetch", vi.fn(async(url: string) => new Response(JSON.stringify(
    !String(url).endsWith("/session") ? {documents: []} : String(url).startsWith(service.url) ? cloudSession : devSession,
  ), {headers: {"Content-Type": "application/json"}})))
  const {editor} = await mountEditor()
  const host = editor as any
  host.settings = {...defaultAppSettings(), cloudServices: [service], activeCloudServiceId: service.id, cloudServicesConfigured: true}
  await host.loginToBackend(undefined, true)
  expect(host.settings.cloudServices).toHaveLength(2)
  expect(host.settings.cloudServices[1].url).toBe(devSession.apiBaseUrl)
  expect(host.settings.activeCloudServiceId).toBe(service.id)
  expect(host.backendClient.apiBaseUrl).toBe(cloudSession.apiBaseUrl)
})

it("does not apply a cloud save response after the active service is changed", async () => {
  const {editor} = await mountEditor()
  const host = editor as any
  let finish!: (document: object) => void
  const pending = new Promise(resolve => {finish = resolve})
  const client = {createDocument: vi.fn(() => pending)}
  host.backendClient = client
  host.fileDirty = true
  vi.spyOn(editor, "execute").mockResolvedValue({source: "<p>Draft</p>", checkpointId: "checkpoint"})
  const saving = host.saveBackendDocument()
  await vi.waitFor(() => expect(client.createDocument).toHaveBeenCalledOnce())
  host.backendClient = {apiBaseUrl: "https://replacement.example/api"}
  finish({id: "old-cloud-id", title: "Old response", format: "html"})
  await saving
  expect(host.backendDocumentId).toBeNull()
  expect(host.fileDirty).toBe(true)
  expect(host.fileName).not.toBe("Old response")
})

it.each(["/api", "/other-api"])("discovers only the exact same-host cloud API for a fresh document link (advertised: %s)", async advertisedPath => {
  const base = `${location.origin}/api`
  const session = {kind: "webwriter-cloud-service", version: 1, authentication: "none",
    apiBaseUrl: `${location.origin}${advertisedPath}`, collaborationUrl: location.origin.replace(/^http/, "ws"),
    adminUrl: `${location.origin}/admin`, user: {id: "local-development", name: "Private tester"}, capabilities: ["documents"]}
  vi.stubGlobal("fetch", vi.fn(async(url: string) => new Response(JSON.stringify(
    String(url).endsWith("/session") ? session : {documents: []},
  ), {headers: {"Content-Type": "application/json"}})))
  const {editor} = await mountEditor()
  const host = editor as any
  host.settings = {...defaultAppSettings(), cloudServices: [], activeCloudServiceId: null, cloudServicesConfigured: false}
  await host.loginToBackend(base)
  if(advertisedPath === "/api") {
    expect(host.backendState).toBe("connected")
    expect(host.backendClient.apiBaseUrl).toBe(base)
    expect(host.settings.cloudServices).toEqual([expect.objectContaining({url: base, authentication: "none"})])
  }
  else {
    expect(host.backendState).toBe("unavailable")
    expect(host.backendClient).toBeNull()
    expect(host.settings.cloudServices).toEqual([])
  }
})

it("activates a saved inactive cloud service when opening its document link", async () => {
  const first = {id: "first", type: "url" as const, url: "https://first.example", username: "ada", accessToken: "first-token"}
  const second = {...first, id: "second", url: "https://second.example", accessToken: "second-token"}
  const session = {kind: "webwriter-cloud-service", version: 1, authentication: "bearer",
    apiBaseUrl: `${second.url}/api`, collaborationUrl: "wss://second.example", adminUrl: `${second.url}/admin`,
    user: {id: "ada", name: "Ada"}, capabilities: ["documents"]}
  vi.stubGlobal("fetch", vi.fn(async(url: string) => new Response(JSON.stringify(
    String(url).endsWith("/session") ? session : {documents: []},
  ), {headers: {"Content-Type": "application/json"}})))
  const {editor} = await mountEditor()
  const host = editor as any
  host.settings = {...defaultAppSettings(), cloudServices: [first, second], activeCloudServiceId: first.id}
  host.backendDocumentId = "old-provider-document"
  await host.loginToBackend(session.apiBaseUrl)
  expect(loadAppSettings().activeCloudServiceId).toBe(second.id)
  expect(host.backendClient.apiBaseUrl).toBe(session.apiBaseUrl)
  expect(host.backendDocumentId).toBeNull()
})

it("does not remove a replacement provider's document when an earlier deletion finishes", async () => {
  const {editor} = await mountEditor()
  const host = editor as any
  let finish!: () => void
  const pending = new Promise<void>(resolve => {finish = resolve})
  const client = {deleteDocument: vi.fn(() => pending)}
  host.backendClient = client
  host.savedDocuments = [{id: "same-id", title: "First provider", format: "html", createdAt: "2026-10-05T00:00:00Z", updatedAt: "2026-10-05T00:00:00Z"}]
  vi.stubGlobal("confirm", vi.fn(() => true))
  host.handleSavedDocumentDelete(new CustomEvent("saved-document-delete", {detail: {id: "same-id"}}))
  await vi.waitFor(() => expect(client.deleteDocument).toHaveBeenCalledOnce())
  host.backendClient = {apiBaseUrl: "https://second.example/api"}
  host.savedDocuments = [{id: "same-id", title: "Second provider", format: "html", createdAt: "2026-10-05T00:00:00Z", updatedAt: "2026-10-05T00:00:00Z"}]
  host.backendDocumentId = "same-id"
  finish()
  await vi.waitFor(() => expect(host.fileOperationActive).toBe(false))
  expect(host.savedDocuments[0].title).toBe("Second provider")
  expect(host.backendDocumentId).toBe("same-id")
})

it("updates the dev-server username without reconnecting or losing the saved document", async () => {
  const {editor} = await mountEditor()
  const host = editor as any
  const service = {id: "dev", type: "url" as const, url: "http://localhost:1234/api", username: "Local developer", authentication: "none" as const}
  host.settings = {...defaultAppSettings(), cloudServices: [service], activeCloudServiceId: service.id}
  host.backendSession = {authentication: "none", user: {id: "local-development", name: "Local developer"}}
  const client = {apiBaseUrl: service.url}
  host.backendClient = client
  host.backendDocumentId = "current-document"
  host.editorOpaque = true
  const login = vi.spyOn(host, "loginToBackend")
  const post = vi.spyOn(host, "postFrameControl")
  host.handleAppSettingsChange(new CustomEvent("app-settings-change", {detail: {
    ...host.settings, cloudServices: [{...service, username: "Dev Ada"}],
  }}))
  expect(login).not.toHaveBeenCalled()
  expect(host.backendClient).toBe(client)
  expect(host.backendDocumentId).toBe("current-document")
  expect(host.username).toBe("Dev Ada")
  expect(post).toHaveBeenCalledWith("username", {username: "Dev Ada"})
})


describe("list toolbox type changes", () => {
  it.each(["indentListItems", "outdentListItems"])("routes %s from the toolbox to the frame", async type => {
    const editor = new DomEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const focus = vi.spyOn(editor as any, "focusEditor").mockImplementation(() => {})
    ;(editor as any).editingUIListeners["ribbon-button-click"](new CustomEvent("ribbon-button-click", {detail: {label: type}}))
    expect(execute).toHaveBeenCalledWith({type})
    await Promise.resolve()
    expect(focus).toHaveBeenCalled()
  })

  it("forwards scoped list commands and rejects invalid types and scopes", async () => {
    const editor = new DomEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    vi.spyOn(editor as any, "focusEditor").mockImplementation(() => {})
    const selectionTypes = [{localName: "ul", namespaceURI: "http://www.w3.org/1999/xhtml"}]
    const listener = (editor as any).editingUIListeners["list-type-change"]
    listener(new CustomEvent("list-type-change", {detail: {listType: "ol", selectionTypes}}))
    expect(execute).toHaveBeenCalledWith({type: "setListType", listType: "ol", selectionTypes})
    for(const detail of [{listType: "dl", selectionTypes}, {listType: "ol"}, {listType: "ul", selectionTypes: []},
      {listType: "ol", selectionTypes: [{localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml"}]},
      {listType: "ol", selectionTypes: [{localName: "ul", namespaceURI: "http://www.w3.org/2000/svg"}]}]) {
      listener(new CustomEvent("list-type-change", {detail}))
    }
    expect(execute).toHaveBeenCalledTimes(1)
    await Promise.resolve()
  })
})

describe("heading toolbox level changes", () => {
  it("forwards a scoped heading command and rejects invalid levels and scopes", async () => {
    const editor = new DomEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    vi.spyOn(editor as any, "focusEditor").mockImplementation(() => {})
    const selectionType = {localName: "h2", namespaceURI: "http://www.w3.org/1999/xhtml"}
    const listener = (editor as any).editingUIListeners["heading-level-change"]
    listener(new CustomEvent("heading-level-change", {detail: {level: "h4", selectionType}}))
    expect(execute).toHaveBeenCalledWith({type: "setBlockType", tag: "h4", selectionType})
    for(const detail of [{level: "h7", selectionType}, {level: "h1"},
      {level: "h1", selectionType: {...selectionType, localName: "p"}},
      {level: "h1", selectionType: {...selectionType, namespaceURI: "http://www.w3.org/2000/svg"}}]) {
      listener(new CustomEvent("heading-level-change", {detail}))
    }
    expect(execute).toHaveBeenCalledTimes(1)
    await Promise.resolve()
  })
})

describe("document collaboration menu", () => {
  it.each([false, true, "unavailable"] as const)("joins the cloud collaboration room only when editing links are enabled (%s)", async enabled => {
    const {editor} = await mountEditor()
    const host = editor as any
    const sharingEnabled = enabled === true
    const content = '<picture style="filter: blur(2px)"><img src="data:image/png;base64,AQID"></picture><p></p>'
    const client = {
      apiBaseUrl: "http://localhost:1234/api",
      getDocument: vi.fn().mockResolvedValue({id: "saved", title: "Saved", format: "html", content}),
      getDocumentSharing: enabled === "unavailable" ? vi.fn().mockRejectedValue(new Error("Sharing unavailable"))
        : vi.fn().mockResolvedValue(sharingEnabled ? {enabled: true, token: "editing-token"} : {enabled: false}),
    }
    host.backendClient = client
    host.collaborationRoom = "document-previous"
    host.sharedDocumentToken = "previous-token"
    const disconnect = vi.spyOn(host, "clearDocumentCollaboration")
    const rooms: Array<string | null> = []
    const reload = vi.spyOn(host, "reloadDocument").mockImplementation(async (...args) => {
      ;(args[4] as {beforeSwitch: () => void}).beforeSwitch()
      rooms.push(host.collaborationRoom)
    })

    await host.openBackendDocument("saved")

    expect(client.getDocumentSharing).toHaveBeenCalledWith("saved")
    expect(disconnect).toHaveBeenCalledOnce()
    expect(rooms).toEqual([sharingEnabled ? "document-saved" : null])
    expect(reload).toHaveBeenCalledWith(content, false, "http://localhost:1234/api/documents/saved", true, {discardRecovery: false, beforeSwitch: expect.any(Function)})
    expect(new URL(host.syncUrl).searchParams.get("session")).toBe(sharingEnabled ? "document-saved" : null)
    expect(host.sharedDocumentToken).toBeNull()
    expect(host.linkSharingEnabled).toBe(sharingEnabled)
    expect(host.collaborationLink ? new URL(host.collaborationLink).searchParams.get("open") : "")
      .toBe(sharingEnabled ? "http://localhost:1234/api/shared-documents/editing-token" : "")
    expect(host.collaborationError).toBe(enabled === "unavailable" ? "Sharing unavailable" : "")
  })

  it("keeps the editor path and unrelated URL state when generating an open link", async () => {
    const {editor} = await mountEditor()
    history.replaceState({previous: true}, "", "/editor/?other=a+b&open=old#part%20one")
    ;(editor as any).updateDocumentURL("https://storage.example/api/documents/new%2Flesson")
    const url = new URL(location.href)
    expect(url.pathname).toBe("/editor/")
    expect(url.search).toBe("?other=a+b&open=https%3A%2F%2Fstorage.example%2Fapi%2Fdocuments%2Fnew%252Flesson")
    expect(url.hash).toBe("#part%20one")
    expect(history.state).toEqual({previous: true})
    history.replaceState({}, "", "/")
  })

  it("enables and revokes editing links through the server for a saved document", async () => {
    const {editor} = await mountEditor()
    history.replaceState({}, "", "/editor/?other=keep&session=collab&share=old&liveSession=old&liveToken=old&role=host#section")
    const host = editor as any
    const setDocumentSharing = vi.fn().mockResolvedValueOnce({enabled: true, token: "editing-token"}).mockResolvedValueOnce({enabled: false})
    host.backendClient = {apiBaseUrl: "http://localhost:1234/api", setDocumentSharing}
    host.backendDocumentId = "saved"
    host.storageLocation = "development-server"
    host.collaborationRoom = "document-saved"
    await host.handleLinkSharingChange(new CustomEvent("link-sharing-change", {detail: {enabled: true}}))
    expect(setDocumentSharing).toHaveBeenCalledWith("saved", true)
    const link = new URL(host.collaborationLink)
    expect(link.pathname).toBe("/editor/")
    expect(link.searchParams.get("open")).toBe("http://localhost:1234/api/shared-documents/editing-token")
    expect(link.searchParams.get("other")).toBe("keep")
    expect(link.searchParams.has("session")).toBe(false)
    expect(link.searchParams.has("share")).toBe(false)
    expect(link.searchParams.has("liveSession")).toBe(false)
    expect(link.searchParams.has("liveToken")).toBe(false)
    expect(link.searchParams.has("role")).toBe(false)
    expect(link.hash).toBe("#section")
    history.replaceState({}, "", "/")
    expect(host.linkSharingEnabled).toBe(true)
    await host.handleLinkSharingChange(new CustomEvent("link-sharing-change", {detail: {enabled: false}}))
    expect(setDocumentSharing).toHaveBeenLastCalledWith("saved", false)
    expect(host.collaborationLink).toBe("")
  })

  it("prompts before moving a local document and does nothing when cancelled", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const save = vi.spyOn(host, "saveBackendDocument").mockResolvedValue(true)
    const confirm = vi.fn().mockReturnValue(false)
    vi.stubGlobal("confirm", confirm)
    const request = host.handleLinkSharingChange(new CustomEvent("link-sharing-change", {detail: {enabled: true}}))
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const dialog = ribbon.shadowRoot!.querySelector<HTMLDialogElement>("#link-sharing-dialog")!
    await vi.waitFor(() => expect(dialog.open).toBe(true))
    expect(dialog.textContent).toContain("Move this document to the server")
    expect(confirm).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
    dialog.querySelector<HTMLButtonElement>("footer button")!.click()
    await request
    expect(save).not.toHaveBeenCalled()
    expect(host.linkSharingBusy).toBe(false)
    expect(host.linkSharingEnabled).toBe(false)
  })

  it("moves a local document before creating an editing link", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const setDocumentSharing = vi.fn().mockResolvedValue({enabled: true, token: "editing-token"})
    host.backendClient = {apiBaseUrl: "http://localhost:1234/api", setDocumentSharing}
    host.fileHandle = {name: "Local.html"}
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    vi.spyOn(host, "saveBackendDocument").mockImplementation(async () => {
      expect(setDocumentSharing).not.toHaveBeenCalled()
      host.backendDocumentId = "moved"
      host.storageLocation = "development-server"
      return true
    })
    const reload = vi.spyOn(host, "reloadEditor").mockResolvedValue(undefined)
    const request = host.handleLinkSharingChange(new CustomEvent("link-sharing-change", {detail: {enabled: true}}))
    const dialog = ribbon.shadowRoot!.querySelector<HTMLDialogElement>("#link-sharing-dialog")!
    await vi.waitFor(() => expect(dialog.open).toBe(true))
    expect(setDocumentSharing).not.toHaveBeenCalled()
    dialog.querySelector<HTMLButtonElement>(".primary")!.click()
    await request
    expect(reload).toHaveBeenCalledOnce()
    expect(host.fileHandle).toBeNull()
    expect(host.collaborationRoom).toBe("document-moved")
    expect(new URL(host.syncUrl).searchParams.get("session")).toBe("document-moved")
    expect(setDocumentSharing).toHaveBeenCalledWith("moved", true)
  })

  it("does not enable sharing when the move fails or the document is replaced during the request", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const setDocumentSharing = vi.fn()
    host.backendClient = {apiBaseUrl: "http://localhost:1234/api", setDocumentSharing}
    vi.spyOn(editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!, "confirmLinkSharing").mockResolvedValue(true)
    vi.spyOn(host, "saveBackendDocument").mockResolvedValue(undefined)
    await host.handleLinkSharingChange(new CustomEvent("link-sharing-change", {detail: {enabled: true}}))
    expect(setDocumentSharing).not.toHaveBeenCalled()
    expect(host.collaborationError).toContain("Save the document")
    host.backendDocumentId = "original"
    host.storageLocation = "development-server"
    host.collaborationRoom = "document-original"
    setDocumentSharing.mockImplementation(async () => {
      host.backendDocumentId = "replacement"
      return {enabled: true, token: "old-token"}
    })
    await host.handleLinkSharingChange(new CustomEvent("link-sharing-change", {detail: {enabled: true}}))
    expect(host.linkSharingEnabled).toBe(false)
  })

  it("does not move a replacement document after link sharing was confirmed", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const save = vi.spyOn(host, "saveBackendDocument").mockResolvedValue(true)
    const request = host.handleLinkSharingChange(new CustomEvent("link-sharing-change", {detail: {enabled: true}}))
    const dialog = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!.shadowRoot!.querySelector<HTMLDialogElement>("#link-sharing-dialog")!
    await vi.waitFor(() => expect(dialog.open).toBe(true))
    host.clearDocumentCollaboration()
    dialog.querySelector<HTMLButtonElement>(".primary")!.click()
    await request
    expect(save).not.toHaveBeenCalled()
    expect(host.linkSharingBusy).toBe(false)
  })
})


it("opens a server editing link without an account and passes its token to collaboration", async () => {
  const {editor} = await mountEditor()
  const host = editor as any
  const token = "a".repeat(43)
  const session = {kind: "webwriter-dev-server", version: 1, authentication: "none", user: {id: "local", name: "Local"},
    apiBaseUrl: "http://localhost:1234/api", collaborationUrl: "ws://localhost:1234", adminUrl: "http://localhost:1234/admin", capabilities: ["documents", "collaboration"]}
  const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(session), {headers: {"Content-Type": "application/json"}}))
    .mockResolvedValueOnce(new Response(JSON.stringify({document: {id: "shared", title: "Shared", format: "html", content: "<p>Editable</p>"}}), {headers: {"Content-Type": "application/json"}}))
  vi.stubGlobal("fetch", fetch)
  const reload = vi.spyOn(host, "reloadDocument").mockImplementation(async (...args) => {
    ;(args[4] as {beforeSwitch: () => void}).beforeSwitch()
  })
  await host.restoreLinkedDocument(`http://localhost:1234/api/shared-documents/${token}`)
  expect(reload).toHaveBeenCalledWith("<p>Editable</p>", false, "http://localhost:1234/api/documents/shared", true, {beforeSwitch: expect.any(Function)})
  expect(host.backendDocumentId).toBe("shared")
  expect(new URL(host.syncUrl).searchParams.get("session")).toBe("document-shared")
  expect(new URL(host.syncUrl).searchParams.get("share")).toBe(token)
  expect(host.previewActive).toBe(false)
  expect(fetch.mock.calls.every(([, init]) => !init.headers.Authorization)).toBe(true)
})

it("moves a server Save As copy into its own collaboration room", async () => {
  const {editor} = await mountEditor()
  const host = editor as any
  host.backendDocumentId = "original"
  host.collaborationRoom = "document-original"
  host.sharedDocumentToken = "original-token"
  host.collaborationLink = "original-link"
  host.linkSharingEnabled = true
  host.backendClient = {apiBaseUrl: "http://localhost:1234/api", createDocument: vi.fn().mockResolvedValue({id: "copy", title: "Copy", format: "html", content: "<p>Copy</p>"})}
  const draft = seedRecoveryDraft(editor)
  const remove = vi.spyOn(documentRecoveryStorage, "deleteDocumentRecovery").mockResolvedValue()
  mockSaveSnapshot(editor, "<p>Copy</p>")
  const reconnect = vi.spyOn(host, "reloadEditor").mockImplementation(async () => {
    expect(remove).not.toHaveBeenCalled()
    host.frameRevision++
  })
  await host.saveBackendDocument(true)
  expect(reconnect).toHaveBeenCalledOnce()
  expect(host.collaborationRoom).toBe("document-copy")
  expect(host.sharedDocumentToken).toBeNull()
  expect(host.linkSharingEnabled).toBe(false)
  expect(new URL(location.href).searchParams.get("open")).toBe("http://localhost:1234/api/documents/copy")
  expect(remove).toHaveBeenCalledExactlyOnceWith(draft.id, expect.any(AbortSignal))
  expect(host.documentRecoveryCheckpoint).toBeNull()
})

it("preserves the editing capability URL when saving a shared document", async () => {
  const {editor} = await mountEditor()
  const host = editor as any
  const reference = `http://localhost:1234/api/shared-documents/${"a".repeat(43)}`
  const url = new URL(location.href)
  url.searchParams.set("open", reference)
  history.replaceState(null, "", url)
  host.backendDocumentId = "shared"
  host.collaborationRoom = "document-shared"
  host.sharedDocumentToken = "a".repeat(43)
  host.backendClient = {apiBaseUrl: "http://localhost:1234/api", updateDocument: vi.fn().mockResolvedValue({id: "shared", title: "Shared", format: "html"})}
  mockSaveSnapshot(editor, "<p>Edited</p>")
  await host.saveBackendDocument()
  expect(new URL(location.href).searchParams.get("open")).toBe(reference)
  expect(host.sharedDocumentToken).toBe("a".repeat(43))
})

describe("an editor another page embeds (embed-entry.ts)", () => {
  const html = '<!DOCTYPE html><html lang="de"><head><title>Brüche</title></head><body><p>Zähler</p></body></html>'

  it("opens the page's document under the page's name and waits for it before its first frame", async () => {
    const {editor} = await mountEditor(editor => { editor.embedded = true })
    const host = editor as any
    const start = vi.fn()
    host.embeddedStartup = {ready: Promise.resolve(), start}
    const reload = vi.spyOn(host, "reloadDocument").mockResolvedValue(undefined)
    host.fileDirty = true

    expect(await editor.loadDocument(html, {name: "Neues Material"})).toBe(true)
    expect(reload).toHaveBeenCalledWith(html, false, null, true, {discardRecovery: true})
    expect(host.fileName).toBe("Neues Material")
    expect(host.fileFormat).toBe("html")
    expect(editor.dirty).toBe(false)
    expect(start).toHaveBeenCalledOnce()
  })

  it("offers the page's AI service with the tokens the page hands over, renews them, and serves only the AI", async () => {
    const api = "https://edumix.example/webwriter/api"
    const session = {kind: "webwriter-cloud-service", version: 1, authentication: "bearer", user: {id: "ada", name: "Ada"},
      apiBaseUrl: api, collaborationUrl: "wss://edumix.example", adminUrl: "https://edumix.example/profile",
      capabilities: ["documents", "providers", "inference"]}
    const json = (value: unknown) => new Response(JSON.stringify(value), {headers: {"content-type": "application/json"}})
    const fetcher = vi.fn(async (input: RequestInfo | URL) => String(input) === `${api}/session` ? json(session) : json({providers: [], activeProviderId: null}))
    vi.stubGlobal("fetch", fetcher)
    const token = vi.fn()
      .mockResolvedValueOnce({accessToken: "first", expiresAt: Date.now() + 3_600_000})
      .mockResolvedValueOnce({accessToken: "second", expiresAt: Date.now() + 7_200_000})
      .mockRejectedValueOnce(new Error("signed out"))
    const {editor} = await mountEditor(editor => { editor.embedded = true; editor.aiService = {url: api, token} })
    const host = editor as any
    await vi.waitFor(() => expect(host.embeddedAIClient).not.toBeNull())
    await editor.updateComplete
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    expect(ribbon.aiBackendClient).toBe(host.embeddedAIClient)
    // Only the AI: the cloud button and documents stay the page's.
    expect(ribbon.backendClient).toBeNull()
    const sessionCall = fetcher.mock.calls.find(([url]) => String(url) === `${api}/session`) as unknown as [string, RequestInit]
    expect(new Headers(sessionCall[1].headers).get("Authorization")).toBe("Bearer first")

    // The service turns a token down: the page hands over a fresh one for the same connection.
    const client = host.embeddedAIClient
    await host.renewEmbeddedAIToken(client, host.embeddedAISequence)
    fetcher.mockClear()
    await client.authorizedFetch(`${api}/inference/providers/edumix/models`)
    expect(new Headers((fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].headers).get("Authorization")).toBe("Bearer second")
    expect(host.embeddedAIClient).toBe(client)
    // Nobody signed in on the page any more: the service's providers go.
    await host.renewEmbeddedAIToken(client, host.embeddedAISequence)
    expect(host.embeddedAIClient).toBeNull()
  })

  it("takes no AI service while it is not embedded", async () => {
    const token = vi.fn().mockResolvedValue({accessToken: "t"})
    const {editor} = await mountEditor(editor => { editor.aiService = {url: "https://edumix.example/webwriter/api", token} })
    await editor.updateComplete
    expect(token).not.toHaveBeenCalled()
    expect((editor as any).embeddedAIClient).toBeNull()
  })

  it("opens in Preview when the page asks, as the Preview button does", async () => {
    const {editor} = await mountEditor(editor => { editor.embedded = true })
    const host = editor as any
    const enter = vi.spyOn(host, "enterPreview").mockImplementation(async () => { host.previewActive = true })
    expect(await editor.showPreview()).toBe(true)
    expect(enter).toHaveBeenCalledOnce()
    enter.mockImplementation(async () => {})
    host.previewActive = false
    expect(await editor.showPreview()).toBe(false)
  })

  it("saves through the page and leaves the page's address alone", async () => {
    const saveHandler = vi.fn().mockResolvedValue(undefined)
    const {editor} = await mountEditor(editor => { editor.embedded = true; editor.saveHandler = saveHandler })
    const host = editor as any
    const address = location.href
    const replace = vi.spyOn(history, "replaceState")
    mockSaveSnapshot(editor, "<p>Edited</p>")
    host.fileDirty = true

    await host.saveDocument()
    expect(saveHandler).toHaveBeenCalledExactlyOnceWith({content: "<p>Edited</p>", format: "html"})
    expect(editor.dirty).toBe(false)
    host.updateDocumentURL("local:other")
    expect(replace).not.toHaveBeenCalled()
    expect(location.href).toBe(address)
  })

  it("includes a frame flush in one embedded write and keeps later unsaved edits", async () => {
    const saveHandler = vi.fn().mockResolvedValue(undefined)
    const {editor} = await mountEditor(editor => { editor.embedded = true; editor.saveHandler = saveHandler })
    const host = editor as any
    const prepare = vi.spyOn(host, "prepareSave")
      .mockImplementationOnce(async () => {
        host.documentChangeSequence++
        return {source: "old", recordCheckpoint: vi.fn()}
      }).mockResolvedValue({source: "new", recordCheckpoint: vi.fn()})
    host.fileDirty = true
    expect(await editor.save()).toBe(true)
    expect(prepare).toHaveBeenCalledTimes(2)
    expect(saveHandler).toHaveBeenCalledExactlyOnceWith({content: "new", format: "html"})
    host.fileDirty = true
    saveHandler.mockImplementationOnce(async () => { host.documentChangeSequence++ })
    expect(await editor.save()).toBe(false)
  })

  it("saves for the page on demand and says whether the document is saved now", async () => {
    const saveHandler = vi.fn().mockResolvedValue(undefined)
    const {editor} = await mountEditor(editor => { editor.embedded = true; editor.saveHandler = saveHandler })
    const host = editor as any
    mockSaveSnapshot(editor, "<p>Edited</p>")
    host.fileDirty = true
    expect(await editor.save()).toBe(true)
    expect(saveHandler).toHaveBeenCalledExactlyOnceWith({content: "<p>Edited</p>", format: "html"})
    expect(editor.dirty).toBe(false)

    saveHandler.mockRejectedValueOnce(new Error("Someone else saved this material."))
    vi.spyOn(console, "error").mockImplementation(() => {})
    host.fileDirty = true
    expect(await editor.save()).toBe(false)
    expect(editor.dirty).toBe(true)
    // Outside a page that embeds it there is nothing to save to.
    const {editor: own} = await mountEditor()
    expect(await own.save()).toBe(false)
  })

  it("keeps a locked preview: no Preview button, and the preview cannot be left", async () => {
    const {editor} = await mountEditor(editor => { editor.embedded = true; editor.previewLocked = true })
    const host = editor as any
    expect(editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!.previewLocked).toBe(true)
    host.previewActive = true
    expect(await host.exitPreview()).toBe(false)
    expect(host.previewActive).toBe(true)
  })

  it("keeps the changes unsaved and says why when the page cannot save", async () => {
    const {editor} = await mountEditor(editor => {
      editor.embedded = true
      editor.saveHandler = vi.fn().mockRejectedValue(new Error("Someone else saved this material."))
    })
    const host = editor as any
    const errors: unknown[] = []
    editor.addEventListener("file-error", event => errors.push((event as CustomEvent).detail.error))
    vi.spyOn(console, "error").mockImplementation(() => {})
    mockSaveSnapshot(editor, "<p>Edited</p>")
    host.fileDirty = true

    await host.saveDocument()
    expect(editor.dirty).toBe(true)
    expect(errors).toEqual([new Error("Someone else saved this material.")])
  })

  it("tells the page about unsaved changes", async () => {
    const {editor} = await mountEditor(editor => { editor.embedded = true })
    const reports: boolean[] = []
    editor.addEventListener("dirty-change", event => reports.push((event as CustomEvent<{dirty: boolean}>).detail.dirty))
    ;(editor as any).fileDirty = true
    await editor.updateComplete
    ;(editor as any).fileDirty = false
    await editor.updateComplete
    expect(reports).toEqual([true, false])
  })

  it("answers only the keys pressed inside it, and names the page as its frames' host", async () => {
    const {editor} = await mountEditor(editor => { editor.embedded = true })
    const save = vi.spyOn(editor as any, "saveDocument").mockResolvedValue(undefined)
    document.body.dispatchEvent(new KeyboardEvent("keydown", {key: "s", ctrlKey: true, metaKey: true, bubbles: true, composed: true}))
    expect(save).not.toHaveBeenCalled()

    const frame = new URL((editor as any).frameShellURL("editor", 3))
    expect(frame.searchParams.get("host")).toBe(location.origin)
  })

  it("gives the ribbon the page's close button only when embedded", async () => {
    const {editor} = await mountEditor(editor => { editor.embedded = true; editor.closeLabel = "Back to the lesson" })
    expect(editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!.closeLabel).toBe("Back to the lesson")
    const {editor: own} = await mountEditor(editor => { editor.closeLabel = "Back to the lesson" })
    expect(own.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!.closeLabel).toBe("")
  })

  it("does not open the address's document or watch the page's unload", async () => {
    const original = location.href
    const url = new URL(location.href)
    url.searchParams.set("open", "http://localhost:3000/api/documents/d1")
    history.replaceState(null, "", url)
    const added = vi.spyOn(window, "addEventListener")
    try {
      const restore = vi.fn()
      await mountEditor(editor => {
        editor.embedded = true
        vi.spyOn(editor as any, "restoreLinkedDocument").mockImplementation(restore)
      })
      expect(restore).not.toHaveBeenCalled()
      expect(added.mock.calls.map(([type]) => type)).not.toContain("beforeunload")
    }
    finally {
      history.replaceState(null, "", original)
    }
  })
})

describe("media search", () => {
  it("searches for a placeholder and for the ribbon, and hands the choice to the editor frame", async () => {
    const editor = new DomEditor()
    document.body.append(editor)
    await editor.updateComplete
    const host = editor as any
    vi.spyOn(host, "isEditorMessage").mockReturnValue(true)
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(true)
    const choice = {id: "openverse:1", kind: "image", title: "Oak", url: "https://media.example/oak.jpg", license: "CC-BY-4.0",
      sourceUrl: "https://media.example/oak", provider: "Openverse", attribution: "“Oak”, CC-BY-4.0"}
    const open = vi.spyOn(MediaSearchDialog.prototype, "open").mockResolvedValue(choice as never)
    try {
      host.handleEditorMessage(new MessageEvent("message", {data: {type: "editor-media-search-request", id: "request-1", kind: "pdf"}}))
      expect(open).not.toHaveBeenCalled()
      host.handleEditorMessage(new MessageEvent("message", {data: {type: "editor-media-search-request", id: "request-1", kind: "image"}}))
      await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({type: "applyMediaSearchResult", id: "request-1", result: choice}))
      expect(open).toHaveBeenCalledWith("image")
      expect(editor.renderRoot.querySelectorAll("media-search-dialog")).toHaveLength(1)

      host.handleRibbonButtonClick(new CustomEvent("ribbon-button-click", {detail: {label: "media-search:video"}}))
      await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({type: "insertMediaSearchResult", result: choice}))
      expect(open).toHaveBeenLastCalledWith("video")
      open.mockResolvedValueOnce(null)
      execute.mockClear()
      host.handleRibbonButtonClick(new CustomEvent("ribbon-button-click", {detail: {label: "media-search:audio"}}))
      await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(3))
      await Promise.resolve()
      expect(execute).not.toHaveBeenCalledWith(expect.objectContaining({type: "insertMediaSearchResult"}))
      expect(editor.renderRoot.querySelectorAll("media-search-dialog")).toHaveLength(1)
    }
    finally { editor.remove() }
  })
})

describe("AI media search", () => {
  it("gives the AI media addresses with their credit through a replaceable fetch, and says when the search is unavailable", async () => {
    const editor = new DomEditor()
    const host = editor as any
    const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({result_count: 1, page_count: 1, results: [{
      id: "a", title: "Oak", url: "https://media.example/oak.jpg", foreign_landing_url: "https://media.example/oak", creator: "Ann",
      license: "by", license_version: "4.0", width: 800, height: 600,
    }]}), {headers: {"content-type": "application/json"}})).mockResolvedValueOnce(new Response("{}", {status: 429}))
    editor.mediaSearchFetch = fetch
    expect(await host.handleAIDocumentTool({id: "s1", name: "search_media", arguments: {query: "oak", kind: "image"}})).toEqual({
      status: "ok", page: 1, hasNext: false, total: 1, results: [{url: "https://media.example/oak.jpg", title: "Oak", kind: "image", size: "800×600",
        license: "CC-BY-4.0", source: "https://media.example/oak", credit: {"data-ww-attribution-type": "attribution", "data-ww-attribution-name": "Ann",
          "data-ww-license": "CC-BY-4.0", "data-ww-attribution-contact": "https://media.example/oak"}}],
    })
    expect(new URL(fetch.mock.calls[0][0]).pathname).toBe("/v1/images/")
    expect(await host.handleAIDocumentTool({id: "s2", name: "search_media", arguments: {query: "oak", kind: "audio"}}))
      .toEqual({status: "unavailable", message: expect.stringContaining("too many searches")})
    await expect(host.handleAIDocumentTool({id: "s3", name: "search_media", arguments: {query: "oak", kind: "pdf"}})).rejects.toThrow(/image, audio or video/)
  })
})
