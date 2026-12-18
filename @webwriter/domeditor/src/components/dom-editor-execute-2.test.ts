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
import {runWidgetReferee} from "../live-game"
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

describe("DomEditor.execute() (part 2)", () => {
  it("opens Feedback only for the current authenticated preview frame", async () => {
    const {editor} = await mountEditor()
    Object.assign(editor, {previewActive: true})
    await editor.updateComplete
    const frame = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.preview-frame")!
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    await toolbox.updateComplete
    const nonce = (editor as unknown as {bridgeNonce: string}).bridgeNonce
    const request = (source: Window | null, bridgeNonce: string, origin = window.location.origin) =>
      window.dispatchEvent(new MessageEvent("message", {source, origin, data: {type: "preview-frame-open-feedback", bridgeNonce}}))
    request(window, nonce)
    request(frame.contentWindow, "wrong")
    request(frame.contentWindow, nonce, "https://untrusted.test")
    expect(toolbox.activeTool).toBeNull()
    request(frame.contentWindow, nonce)
    expect(toolbox.activeTool).toBe("Feedback")
  })

  it("exits preview from the file tab", async () => {
    const {editor} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!.click()
    await editor.updateComplete
    await ribbon.updateComplete

    ribbon.shadowRoot!.querySelector('ribbon-tab[label="File"]')!.shadowRoot!.querySelector<HTMLButtonElement>("button")!.click()
    await editor.updateComplete
    await ribbon.updateComplete

    expect((editor as unknown as {previewActive: boolean}).previewActive).toBe(true)
    expect(ribbon.shadowRoot!.querySelectorAll("ribbon-tab")).toHaveLength(1)
    expect(ribbon.activeMenu).toBe("File")
  })

  it("keeps repeated preview toggles on the same ribbon animation path", async () => {
    const {editor, iframe} = await mountEditor()
    // Theme fidelity is covered separately; these repeated transitions need
    // only a small stylesheet rather than parsing the full theme each time.
    iframe.contentDocument!.querySelector('style[data-ww-theme="base"]')!.textContent = "p { color: black }"
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!

    for(let cycle = 0; cycle < 3; cycle++) {
      ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!.click()
      await editor.updateComplete
      await ribbon.updateComplete
      expect((ribbon as AppRibbon).expanded).toBe(true)
      expect(ribbon.hasAttribute("preview-transition")).toBe(true)
      expect(ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")
        ?.querySelector(".preview-label")).toBeNull()

      ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!.click()
      await editor.updateComplete
      await ribbon.updateComplete
      expect((ribbon as AppRibbon).expanded).toBe(true)
      expect(ribbon.hasAttribute("preview-transition")).toBe(true)
    }
  })

  it("opens the preview Feedback toolbox and delivers messages through the live session", async () => {
    const {editor, iframe} = await mountEditor()
    const authored = iframe.contentDocument!.body.innerHTML
    const host = new LiveSession({id: "editor-feedback", role: "host", baseHTML: "<p>Document</p>"})
    const participant = new LiveSession({id: "editor-feedback", role: "learner", learner: {id: "ada", name: "Ada", color: "#123456"}})
    try {
      ;(editor as any).previewActive = true
      ;(editor as any).connectLiveSession(host, "host")
      await editor.updateComplete
      const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
      await toolbox.updateComplete
      expect(toolbox.hidden).toBe(false)
      const timeline = editor.shadowRoot!.querySelector("live-session-controls")!
      expect(getComputedStyle(timeline).backgroundColor).toBe("transparent")
      expect(getComputedStyle(timeline).borderBottomWidth).toBe("0px")
      expect(toolbox.preview).toBe(true)
      toolbox.shadowRoot!.querySelector<HTMLButtonElement>('[data-tool="Feedback"]')!.click()
      await toolbox.updateComplete
      expect(toolbox.activeTool).toBe("Feedback")
      const send = new CustomEvent("live-feedback-send", {detail: {participant: "ada", text: "Well done!"}, cancelable: true})
      expect(toolbox.dispatchEvent(send)).toBe(true)
      await vi.waitFor(() => expect(toolbox.feedbackMessages).toHaveLength(1))
      expect(participant.feedback[0].text).toBe("Well done!")
      expect(iframe.contentDocument!.body.innerHTML).toBe(authored)
      participant.stop()
      const stale = new CustomEvent("live-feedback-send", {detail: {participant: "ada", text: "Too late"}, cancelable: true})
      expect(toolbox.dispatchEvent(stale)).toBe(false)
    }
    finally { participant.destroy(); editor.remove() }
  })

  it("keeps serverless recordings local and resets the clock between preview and live", async () => {
    const {editor} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!.click()
    await editor.updateComplete
    await ribbon.updateComplete
    const controls = editor.shadowRoot!.querySelector<LiveSessionControls>("live-session-controls")!
    const share = () => ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-drawer[label="Learners"] ribbon-button[label="QR"]')!
    const toggle = () => ribbon.shadowRoot!.querySelector<HTMLInputElement>('input[role="switch"][aria-label="Share"]')!
    const toggleRecording = (enabled: boolean) => (editor as any).toggleLiveSession(new CustomEvent("live-session-toggle", {detail: {enabled}}))
    expect(toggle().disabled).toBe(true)
    expect(share().disabled).toBe(true)
    expect(ribbon.shadowRoot!.querySelector('ribbon-drawer[label="Sharing"] ribbon-button[label="Download"]')).not.toBeNull()
    expect(ribbon.shadowRoot!.querySelector('ribbon-drawer[label="Sharing"] ribbon-button[label="Print"]')).not.toBeNull()
    expect(ribbon.shadowRoot!.querySelector('ribbon-drawer[label="Sharing"] ribbon-button[label="Share"]')).toBeNull()
    expect(ribbon.shadowRoot!.querySelector(".learners-summary")).toBeNull()
    expect(controls.live).toBe(false)
    expect((editor as unknown as {liveSession: LiveSession | null}).liveSession).toBeNull()

    vi.useFakeTimers()
    try {
      // Restart the clock under fake timers so its lifecycle can be verified.
      const playback = editor as unknown as {resetLivePlayback(): void}
      playback.resetLivePlayback()
      await vi.advanceTimersByTimeAsync(2500)
      await editor.updateComplete
      expect(controls.currentTime).toBe(2.5)
      expect(controls.duration).toBe(2.5)
      await toggleRecording(true)
      await editor.updateComplete
      await ribbon.updateComplete
      expect(share().disabled).toBe(true)
      expect((editor as any).liveSessionLink).toBe("")
      expect(ribbon.shadowRoot!.querySelector(".learners-summary")?.textContent).toContain("Waiting for participants")
      expect(controls.live).toBe(true)
      expect(controls.currentTime).toBe(0)
      const session = (editor as unknown as {liveSession: LiveSession}).liveSession
      await vi.advanceTimersByTimeAsync(1500)
      await editor.updateComplete
      expect(controls.currentTime).toBe(1.5)
      const stopping = toggleRecording(false)
      await editor.updateComplete
      await ribbon.updateComplete
      const stopDialog = ribbon.shadowRoot!.querySelector<HTMLDialogElement>("#live-session-stop-dialog")!
      expect(stopDialog.open).toBe(true)
      expect(session.status).toBe("connected")
      stopDialog.querySelector<HTMLButtonElement>(".primary")!.click()
      await vi.advanceTimersByTimeAsync(0)
      await stopping
      await editor.updateComplete
      await ribbon.updateComplete
      expect(session.status).toBe("stopped")
      expect(share().disabled).toBe(true)
      expect(controls.live).toBe(false)
      expect(controls.currentTime).toBe(0)
      expect(controls.duration).toBe(0)
      expect(ribbon.shadowRoot!.querySelector(".learners-summary")).toBeNull()
      editor.remove()
      expect(vi.getTimerCount()).toBe(0)
    }
    finally { vi.useRealTimers() }
  })

  it.each(["share", "preview", "return to editing", "file", "compact file", "new shortcut"])("requires confirmation to stop a live session through %s", async action => {
    const {editor} = await mountEditor(editor => Object.assign(editor, {backendState: "connected"}))
    const host = editor as any
    const session = new LiveSession({id: `confirm-stop-${action.replaceAll(" ", "-")}`, role: "host", baseHTML: "<p>Preview</p>"})
    host.previewActive = true
    host.resetLivePlayback()
    host.connectLiveSession(session, "host")
    const focusEditor = vi.spyOn(host, "focusEditor")
    const newDocument = vi.spyOn(host, "newDocument").mockResolvedValue(undefined)
    const learner = new LiveSession({id: session.id, role: "learner"})
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    await editor.updateComplete
    await ribbon.updateComplete
    if(action === "compact file") {
      Object.assign(ribbon, {heightConstrained: true})
      await ribbon.updateComplete
    }
    const share = () => ribbon.shadowRoot!.querySelector<HTMLInputElement>('input[role="switch"][aria-label="Share"]')!
    const requestStop = () => {
      if(action === "share") share().click()
      else if(action === "preview") host.handleRibbonButtonClick(new CustomEvent("ribbon-button-click", {detail: {label: "Preview"}}))
      else if(action === "file") ribbon.shadowRoot!.querySelector('ribbon-tab[label="File"]')!
        .dispatchEvent(new CustomEvent("ribbon-tab-select", {detail: {label: "File"}, bubbles: true}))
      else if(action === "compact file") ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".brand")!.click()
      else if(action === "new shortcut") document.dispatchEvent(new KeyboardEvent("keydown", {key: "N", code: "KeyN", altKey: true, shiftKey: true, cancelable: true}))
      else ribbon.dispatchEvent(new Event("ribbon-preview-exit", {bubbles: true, composed: true}))
    }
    try {
      requestStop()
      const dialog = ribbon.shadowRoot!.querySelector<HTMLDialogElement>("#live-session-stop-dialog")!
      await vi.waitFor(() => expect(dialog.open).toBe(true))
      expect(session.status).toBe("connected")
      expect(learner.status).toBe("connected")
      expect(host.previewActive).toBe(true)
      expect(share().checked).toBe(true)
      expect(ribbon.shadowRoot!.querySelector<HTMLElement>("#ribbon-file-menu")!.hidden).toBe(true)
      dialog.querySelector<HTMLButtonElement>("footer button")!.click()
      await Promise.resolve()
      expect(host.liveSession).toBe(session)
      expect(host.liveSessionActive).toBe(true)
      expect(host.previewActive).toBe(true)
      expect(learner.status).toBe("connected")
      expect(share().checked).toBe(true)
      expect(newDocument).not.toHaveBeenCalled()

      requestStop()
      await vi.waitFor(() => expect(dialog.open).toBe(true))
      dialog.querySelector<HTMLButtonElement>(".primary")!.click()
      await vi.waitFor(() => expect(host.liveSession).toBeNull())
      expect(session.status).toBe("stopped")
      expect(learner.status).toBe("stopped")
      expect(host.liveSessionActive).toBe(false)
      expect(host.previewActive).toBe(action === "share")
      if(action === "new shortcut") await vi.waitFor(() => expect(newDocument).toHaveBeenCalledOnce())
      if(action === "file" || action === "compact file") {
        await vi.waitFor(() => expect(ribbon.menuOpen).toBe(true))
        expect(ribbon.shadowRoot!.querySelector<HTMLElement>("#ribbon-file-menu")!.hidden).toBe(false)
        expect(focusEditor).not.toHaveBeenCalled()
      }
    }
    finally {learner.destroy(); host.disposeLiveSession()}
  })

  it("retains a concluded session until its replay is saved, including after leaving preview", async () => {
    vi.stubGlobal("Worker", ReplayTestWorker)
    const {editor} = await mountEditor()
    const host = editor as any
    await host.enterPreview()
    await host.toggleLiveSession(new CustomEvent("live-session-toggle", {detail: {enabled: true}}))
    const session = host.liveSession as LiveSession
    const learner = new LiveSession({id: session.id, role: "learner", learner: {id: "ada", name: "Ada", color: "red"}})
    learner.publish({kind: "pointer", pointer: {x: 0.1, y: 0.2}})
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    await editor.updateComplete
    const exiting = host.exitPreview()
    await vi.waitFor(() => expect(ribbon.shadowRoot!.querySelector<HTMLDialogElement>("#live-session-stop-dialog")!.open).toBe(true))
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>("#live-session-stop-dialog .primary")!.click()
    await exiting
    await editor.updateComplete
    await ribbon.updateComplete
    expect(host.completedLiveReplays).toHaveLength(1)
    expect(host.completedLiveReplays[0].steps).toEqual([expect.objectContaining({learner: "ada", kind: "pointer"})])
    await host.enterPreview()
    await editor.updateComplete; await ribbon.updateComplete
    expect(ribbon.shadowRoot!.querySelector<HTMLButtonElement>('.reader-replay-save')!.disabled).toBe(false)
    const picker = vi.fn().mockRejectedValueOnce(new DOMException("Cancelled", "AbortError"))
    vi.stubGlobal("showSaveFilePicker", picker)
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>('.reader-replay-save')!.click()
    await vi.waitFor(() => expect(picker).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(host.savingLiveReplay).toBe(false))
    expect(host.completedLiveReplays).toHaveLength(1)
    const report = vi.spyOn(host, "reportFileError").mockImplementation(() => {})
    const abort = vi.fn().mockResolvedValue(undefined)
    picker.mockResolvedValueOnce({name: "lesson.wwreplay", createWritable: async () => ({write: vi.fn().mockRejectedValue(new Error("Disk full")), close: vi.fn(), abort})})
    await host.saveLiveReplay()
    expect(report).toHaveBeenCalledWith(expect.objectContaining({message: "Disk full"}))
    expect(abort).toHaveBeenCalledOnce()
    expect(host.completedLiveReplays).toHaveLength(1)
    const write = vi.fn(), close = vi.fn()
    picker.mockResolvedValueOnce({name: "lesson.wwreplay", createWritable: async () => ({write, close})})
    await host.saveLiveReplay()
    expect(picker.mock.calls[2][0].suggestedName).toMatch(/\.wwreplay$/)
    const saved = await readLiveSessionReplayFile(new Blob(write.mock.calls.map(call => call[0])))
    expect(saved).toMatchObject({format: "webwriter-live-replay", steps: [expect.objectContaining({learner: "ada"})]})
    expect(close).toHaveBeenCalledOnce()
    expect(host.completedLiveReplays).toHaveLength(0)
    learner.destroy(); editor.remove()
  })

  it("saves a running host session as a snapshot without stopping it or deleting its recovery", async () => {
    vi.stubGlobal("Worker", ReplayTestWorker)
    const {editor} = await mountEditor(), host = editor as any
    await host.enterPreview()
    await host.toggleLiveSession(new CustomEvent("live-session-toggle", {detail: {enabled: true}}))
    const session = host.liveSession as LiveSession
    const learner = new LiveSession({id: session.id, role: "learner", learner: {id: "ada", name: "Ada", color: "red"}})
    const write = vi.fn(), close = vi.fn()
    const deleteCount = vi.mocked(liveRecovery.deleteRecoveredSession).mock.calls.length
    vi.stubGlobal("showSaveFilePicker", vi.fn().mockResolvedValue({name: "snapshot.wwreplay", createWritable: async () => ({write, close})}))
    try {
      learner.publish({kind: "pointer", pointer: {x: .1, y: .2}})
      await editor.updateComplete
      const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
      await ribbon.updateComplete
      const button = ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".reader-replay-save")!
      expect(button.disabled).toBe(false)
      button.click()
      await vi.waitFor(() => expect(close).toHaveBeenCalledOnce())
      const replay = await readLiveSessionReplayFile(new Blob(write.mock.calls.map(call => call[0])))
      expect(replay.steps).toEqual([expect.objectContaining({learner: "ada", kind: "pointer"})])
      expect(session.status).not.toBe("stopped")
      expect(host.liveSession).toBe(session)
      expect(host.completedLiveReplays).toHaveLength(0)
      expect(liveRecovery.deleteRecoveredSession).toHaveBeenCalledTimes(deleteCount)
      learner.publish({kind: "pointer", pointer: {x: .2, y: .3}})
      expect(session.steps).toHaveLength(2)
    }
    finally { learner.destroy(); editor.remove() }
  })

  it("copies an opened replay incrementally when no unsaved session is waiting", async () => {
    vi.stubGlobal("Worker", ReplayTestWorker)
    const {editor} = await mountEditor(), host = editor as any
    const replay = {format: "webwriter-live-replay" as const, startedAt: 1, endedAt: 2, baseHTML: "<p>Start</p>", learners: [], steps: [], feedback: []}
    const source = await createLiveSessionReplayFile(replay), write = vi.fn(), close = vi.fn()
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([{getFile: async () => source}]))
    const savePicker = vi.fn().mockResolvedValue({name: "copy.wwreplay", createWritable: async () => ({write, close})})
    vi.stubGlobal("showSaveFilePicker", savePicker)
    try {
      await host.openLiveReplay()
      await host.saveLiveReplay()
      expect(close).toHaveBeenCalledOnce()
      expect(await readLiveSessionReplayFile(new Blob(write.mock.calls.map(call => call[0])))).toEqual(replay)
      expect(host.replayActive).toBe(true)
      const abort = vi.fn().mockResolvedValue(undefined), failedClose = vi.fn()
      savePicker.mockResolvedValueOnce({name: "failed.wwreplay", createWritable: async () => ({
        write: vi.fn().mockRejectedValue(new Error("Disk full")), close: failedClose, abort,
      })})
      const report = vi.spyOn(host, "reportFileError").mockImplementation(() => {})
      await host.saveLiveReplay()
      expect(abort).toHaveBeenCalledOnce()
      expect(failedClose).not.toHaveBeenCalled()
      expect(report).toHaveBeenCalledWith(expect.objectContaining({message: "Disk full"}))
      expect(host.replayActive).toBe(true)
    }
    finally { editor.remove() }
  })

  it("downloads replay data when the browser has no file picker", async () => {
    vi.stubGlobal("Worker", ReplayTestWorker)
    const {editor} = await mountEditor()
    const host = editor as any
    const replay = {format: "webwriter-live-replay", startedAt: 1, endedAt: 2,
      baseHTML: "<p>Start</p>", learners: [], steps: [], feedback: []}
    host.completedLiveReplays = [replay, {...replay, startedAt: 3, endedAt: 4}]
    vi.stubGlobal("showSaveFilePicker", undefined)
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:replay")
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
    await host.saveLiveReplay()
    const data = await readLiveSessionReplayFile(create.mock.calls[0][0] as Blob)
    expect(data.format).toBe("webwriter-live-replay")
    expect((click.mock.instances[0] as HTMLAnchorElement).download).toMatch(/\.wwreplay$/)
    expect(host.completedLiveReplays).toHaveLength(1)
    await host.saveLiveReplay()
    expect(host.completedLiveReplays).toHaveLength(0)
    editor.remove()
  })

  it("restores recovered recordings and deletes only the recording whose notification is closed", async () => {
    vi.stubGlobal("Worker", ReplayTestWorker)
    const records = [
      {id: "one", title: "Lesson", startedAt: 1, updatedAt: 2, finished: false, sequence: 1},
      {id: "two", title: "Next", startedAt: 3, updatedAt: 4, finished: true, sequence: 1},
    ]
    const replay = {format: "webwriter-live-replay" as const, startedAt: 1, endedAt: 2, baseHTML: "<p>Start</p>", learners: [], steps: [], feedback: []}
    vi.mocked(liveRecovery.listRecoveredSessions).mockImplementation(async () => [...records])
    vi.mocked(liveRecovery.readRecoveredSession).mockResolvedValue(replay)
    vi.mocked(liveRecovery.deleteRecoveredSession).mockImplementation(async id => { const index = records.findIndex(record => record.id === id); if(index >= 0) records.splice(index, 1) })
    const {editor} = await mountEditor(), host = editor as any
    try {
      await vi.waitFor(() => expect(host.recoveredLiveReplays).toHaveLength(2))
      await editor.updateComplete
      const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
      await ribbon.updateComplete
      expect(ribbon.shadowRoot!.querySelector(".preview-recovery-alert")?.textContent).toBe("!")
      expect(editor.shadowRoot!.querySelector(".replay-recovery-notice")).toBeNull()
      await host.enterPreview()
      await editor.updateComplete; await ribbon.updateComplete
      expect(ribbon.shadowRoot!.querySelector(".recovery-popover")?.textContent).toContain("Lesson")
      ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".recovery-restore")!.click()
      await vi.waitFor(() => expect(host.replayActive).toBe(true))
      await vi.waitFor(() => expect(host.recoveringLiveReplay).toBe(false))
      expect(host.restoredRecoveryId).toBe("one")
      expect(records).toHaveLength(2)
      await editor.updateComplete; await ribbon.updateComplete
      expect(ribbon.shadowRoot!.querySelector(".recovery-popover")?.textContent).toContain("Recording restored")
      ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".recovery-close")!.click()
      await vi.waitFor(() => expect(records).toHaveLength(1))
      await vi.waitFor(() => expect(host.deletingRecoveredReplay).toBe(false))
      expect(host.replayActive).toBe(true)
      expect(records[0].id).toBe("two")
      expect(host.recoveredLiveReplays[0].id).toBe("two")
      await editor.updateComplete; await ribbon.updateComplete
      ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".recovery-close")!.click()
      await vi.waitFor(() => expect(records).toHaveLength(0))
      await vi.waitFor(() => expect(host.recoveredLiveReplays).toHaveLength(0))
      await vi.waitFor(() => expect(host.deletingRecoveredReplay).toBe(false))
      await editor.updateComplete; await ribbon.updateComplete
      expect(ribbon.shadowRoot!.querySelector(".preview-recovery-alert")).toBeNull()
      expect(ribbon.shadowRoot!.querySelector(".recovery-popover")).toBeNull()
    }
    finally {
      vi.mocked(liveRecovery.listRecoveredSessions).mockImplementation(async () => [])
      editor.remove()
    }
  })

  it("does not expose host recovery controls when opening a learner link", async () => {
    const record = {id: "one", title: "Lesson", startedAt: 1, updatedAt: 2, finished: true, sequence: 1}
    vi.mocked(liveRecovery.listRecoveredSessions).mockResolvedValue([record])
    const {editor} = await mountEditor(), host = editor as any
    try {
      await vi.waitFor(() => expect(host.recoveredLiveReplays).toHaveLength(1))
      vi.spyOn(host, "liveSessionIdFromURL").mockReturnValue("learner-session")
      await host.refreshRecoveredLiveReplays()
      await editor.updateComplete
      expect(host.recoveredLiveReplays).toHaveLength(0)
      expect(editor.shadowRoot!.querySelector(".replay-recovery-notice")).toBeNull()
    }
    finally { vi.mocked(liveRecovery.listRecoveredSessions).mockResolvedValue([]); editor.remove() }
  })

  it("keeps the recovery notice when restore or deletion fails", async () => {
    const record = {id: "broken", title: "Lesson", startedAt: 1, updatedAt: 2, finished: false, sequence: 1}
    vi.mocked(liveRecovery.listRecoveredSessions).mockResolvedValue([record])
    vi.mocked(liveRecovery.readRecoveredSession).mockRejectedValue(new Error("Recovery is incomplete"))
    vi.mocked(liveRecovery.deleteRecoveredSession).mockRejectedValue(new Error("Storage unavailable"))
    const {editor} = await mountEditor(), host = editor as any
    try {
      await vi.waitFor(() => expect(host.recoveredLiveReplays).toHaveLength(1))
      await host.enterPreview()
      await editor.updateComplete
      const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
      await ribbon.updateComplete
      ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".recovery-restore")!.click()
      await vi.waitFor(() => expect(host.fileError).toContain("Recovery is incomplete"))
      expect(host.recoveredLiveReplays).toHaveLength(1)
      await vi.waitFor(() => expect(host.recoveringLiveReplay).toBe(false))
      await editor.updateComplete; await ribbon.updateComplete
      ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".recovery-close")!.click()
      await vi.waitFor(() => expect(host.fileError).toContain("Storage unavailable"))
      expect(host.recoveredLiveReplays).toHaveLength(1)
      expect(ribbon.shadowRoot!.querySelector(".recovery-popover")).not.toBeNull()
    }
    finally {
      vi.mocked(liveRecovery.listRecoveredSessions).mockResolvedValue([])
      vi.mocked(liveRecovery.readRecoveredSession).mockImplementation(async () => { throw new Error("No recovered session") })
      vi.mocked(liveRecovery.deleteRecoveredSession).mockImplementation(async () => {})
      editor.remove()
    }
  })

  it("reports a local recovery failure during a host session", async () => {
    let fail!: (error: Error) => void
    vi.spyOn(liveRecovery, "LiveSessionRecovery").mockImplementation(function(_session, _started, _title, onError) {
      fail = onError
      return {finish: async () => {}} as unknown as liveRecovery.LiveSessionRecovery
    })
    const {editor} = await mountEditor(), host = editor as any
    try {
      const session = new LiveSession({id: "recovery-error-test", role: "host", baseHTML: "<p>Start</p>"})
      host.resetLivePlayback()
      host.connectLiveSession(session, "host")
      await editor.updateComplete
      expect(editor.shadowRoot!.querySelector(".replay-recovery-notice")).toBeNull()
      fail(new Error("Disk full"))
      await editor.updateComplete
      expect(editor.shadowRoot!.querySelector(".replay-recovery-notice")!.textContent).toContain("Local recovery is unavailable")
      expect(host.fileError).toContain("Disk full")
    }
    finally { editor.remove() }
  })

  it("sends host activity to an LRS only after the host explicitly starts delivery", async () => {
    const {editor} = await mountEditor(), host = editor as any
    vi.stubGlobal("crypto", webcrypto)
    const fetcher = vi.fn(async () => new Response("[]", {status: 200}))
    vi.stubGlobal("fetch", fetcher)
    try {
      const session = new LiveSession({id: "lrs-host-test", role: "host", baseHTML: "<p>Start</p>"})
      host.resetLivePlayback()
      host.connectLiveSession(session, "host")
      session.publish({learner: "ada", kind: "widget"})
      await Promise.resolve()
      expect(fetcher).not.toHaveBeenCalled()
      const start = new CustomEvent("start-live-lrs", {cancelable: true, detail: {endpoint: "https://school.example/xapi/", username: "key", password: "secret"}})
      host.startLiveLrs(start)
      expect(start.defaultPrevented).toBe(false)
      session.publish({learner: "ada", kind: "widget"})
      await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
      await vi.waitFor(() => expect(host.lrsStatus?.queued).toBe(0))
      expect(JSON.parse((fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toHaveLength(1)
      host.stopLiveLrs()
      session.publish({learner: "ada", kind: "widget"})
      await Promise.resolve()
      expect(fetcher).toHaveBeenCalledOnce()
    }
    finally { editor.remove(); vi.unstubAllGlobals() }
  })

  it("sends an opened replay to the LRS only after explicit configuration", async () => {
    vi.stubGlobal("Worker", ReplayTestWorker)
    vi.stubGlobal("crypto", webcrypto)
    const {editor} = await mountEditor(), host = editor as any
    const replay = {format: "webwriter-live-replay" as const, sessionId: "saved", startedAt: 1, endedAt: 3, baseHTML: "<p>Start</p>",
      learners: [{id: "ada", name: "Ada", color: "red", firstSeen: 1, lastSeen: 3, connected: false}], feedback: [],
      steps: [{id: "one", learner: "ada", time: 2, kind: "widget" as const}]}
    const replayFile = await createLiveSessionReplayFile(replay)
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([{getFile: async () => replayFile}]))
    const fetcher = vi.fn(async () => new Response(null, {status: 204}))
    vi.stubGlobal("fetch", fetcher)
    try {
      await host.openLiveReplay()
      expect(host.replayActive).toBe(true)
      expect(fetcher).not.toHaveBeenCalled()
      const event = new CustomEvent("start-replay-lrs", {cancelable: true, detail: {endpoint: "https://school.example/xapi", username: "key", password: "secret"}})
      host.startReplayLrs(event)
      expect(event.defaultPrevented).toBe(false)
      await vi.waitFor(() => expect(host.replayLrsStatus).toMatchObject({state: "done", confirmed: 1}))
      expect(fetcher).toHaveBeenCalledOnce()
      expect((fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].method).toBe("PUT")
      expect(host.replayActive).toBe(true)
    }
    finally { editor.remove(); vi.unstubAllGlobals() }
  })

  it("opens and seeks a replay without executing dependencies from the file", async () => {
    vi.stubGlobal("Worker", ReplayTestWorker)
    const {editor} = await mountEditor()
    const host = editor as any
    const openReplay = vi.spyOn(host as {openLiveReplay(event?: Event): Promise<unknown>}, "openLiveReplay")
    const authored = host.editorDocument?.documentElement.outerHTML
    const recorder = new IncrementalPreviewRecorder("<p>First</p>")
    const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
    const replay = {format: "webwriter-live-replay", startedAt: 1000, endedAt: 5000,
      baseHTML: "<p>Original</p>", previewDependencies: {packages: [{scripts: ["https://untrusted.example/evil.js"]}], importMap: null},
      learners: [{id: "ada", name: "Ada", color: "red", firstSeen: 1000, lastSeen: 5000, connected: false}],
      steps: [{id: "one", time: 2000, learner: "ada", kind: "document", htmlCheckpoint: encode(recorder.checkpoint())},
        {id: "two", time: 3000, learner: "ada", kind: "document", htmlUpdate: encode(recorder.capture("<p>Edited</p>")!), scroll: {top: 120, left: 4}}],
      feedback: [{id: "feedback", participant: "ada", time: 2500, text: "Good work"}]}
    const replayFile = await createLiveSessionReplayFile(replay as any)
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([{getFile: async () => replayFile}]))
    try {
      await host.enterPreview()
      const openRibbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
      await editor.updateComplete
      await openRibbon.updateComplete
      openRibbon.shadowRoot!.querySelector<HTMLButtonElement>('.reader-replay-open')!.click()
      expect(openReplay).toHaveBeenCalledOnce()
      await openReplay.mock.results[0].value
      expect(host.replayActive).toBe(true)
      expect(host.replaySelectedLearner).toBe("ada")
      expect(host.liveSession).toBeNull()
      expect(host.liveStreamDuration).toBe(4)
      expect(host.liveStreamPlaying).toBe(false)
      expect(host.previewDocumentHTML).not.toContain("untrusted.example")
      await editor.updateComplete
      const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
      await ribbon.updateComplete
      expect(ribbon.shadowRoot!.querySelector('input[aria-label="Share"]')).toBeNull()
      ribbon.dispatchEvent(new CustomEvent("live-learner-toggle", {detail: {id: "ada", enabled: false}, bubbles: true, composed: true}))
      expect(host.liveLearners[0].enabled).toBe(false)
      ribbon.dispatchEvent(new CustomEvent("live-learner-toggle", {detail: {id: "ada", enabled: true}, bubbles: true, composed: true}))
      ribbon.dispatchEvent(new CustomEvent("replay-learner-select", {detail: {id: "ada"}, bubbles: true, composed: true}))
      await host.seekLiveSession(new CustomEvent("live-session-seek", {detail: {time: 1}}))
      expect(host.liveStatesAtStep.get("ada").html).toBe("<p>First</p>")
      expect(host.previewDocumentHTML).toContain("First")
      expect(host.liveFeedback).toEqual([])
      await host.seekLiveSession(new CustomEvent("live-session-seek", {detail: {time: 1.5}}))
      expect(host.liveStatesAtStep.get("ada").html).toBe("<p>First</p>")
      expect(host.liveFeedback).toEqual([expect.objectContaining({text: "Good work"})])
      const post = vi.spyOn(host, "postToPreview").mockImplementation(() => {})
      host.previewOpaque = true
      await host.seekLiveSession(new CustomEvent("live-session-seek", {detail: {time: 2}}))
      expect(host.liveStatesAtStep.get("ada").html).toBe("<p>Edited</p>")
      expect(host.previewDocumentHTML).toContain("Edited")
      expect(host.liveFeedback).toEqual([expect.objectContaining({text: "Good work"})])
      expect(post).toHaveBeenCalledWith({type: "preview-frame-scroll", top: 120, left: 4})
      await host.seekLiveSession(new CustomEvent("live-session-seek", {detail: {time: 1}}))
      expect(host.liveStatesAtStep.get("ada").html).toBe("<p>First</p>")
      expect(host.liveFeedback).toEqual([])
      vi.useFakeTimers()
      host.livePlaybackLastTick = Date.now()
      host.playLiveSession()
      await vi.advanceTimersByTimeAsync(600)
      expect(host.liveFeedback).toEqual([expect.objectContaining({text: "Good work"})])
      await vi.advanceTimersByTimeAsync(3400)
      expect(host.liveStreamTime).toBe(4)
      expect(host.liveStreamDuration).toBe(4)
      expect(host.liveStreamPlaying).toBe(false)
      await host.exitPreview(false)
      expect(host.replayActive).toBe(false)
      expect(host.completedLiveReplays).toHaveLength(0)
      expect(host.editorDocument?.documentElement.outerHTML).toBe(authored)
    }
    finally { vi.useRealTimers(); recorder.destroy(); editor.remove() }
  })

  it("rejects a malformed replay without changing the open document", async () => {
    vi.stubGlobal("Worker", ReplayTestWorker)
    const {editor} = await mountEditor()
    const host = editor as any
    const report = vi.spyOn(host, "reportFileError").mockImplementation(() => {})
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([{getFile: async () => new File(['{"version":99}'], "bad.wwreplay")}]))
    await host.openLiveReplay()
    expect(report).toHaveBeenCalledOnce()
    expect(host.previewActive).toBe(false)
    expect(host.liveSessionActive).toBe(false)
    editor.remove()
  })

  it("preserves preview on cancellation and replaces an open replay only after validation", async () => {
    vi.stubGlobal("Worker", ReplayTestWorker)
    const {editor} = await mountEditor(), host = editor as any
    const replay = {format: "webwriter-live-replay" as const, startedAt: 1, endedAt: 2, baseHTML: "<p>First replay</p>", learners: [], steps: [], feedback: []}
    const first = await createLiveSessionReplayFile(replay)
    const second = await createLiveSessionReplayFile({...replay, baseHTML: "<p>Second replay</p>"})
    const picker = vi.fn().mockRejectedValueOnce(new DOMException("Cancelled", "AbortError"))
      .mockResolvedValueOnce([{getFile: async () => first}])
      .mockResolvedValueOnce([{getFile: async () => new Blob(["bad"])}])
      .mockResolvedValueOnce([{getFile: async () => second}])
    vi.stubGlobal("showOpenFilePicker", picker)
    try {
      await host.enterPreview()
      const source = host.previewDocumentHTML, selection = {marker: "preview bookmark"}
      host.previewSelection = selection
      await host.openLiveReplay()
      expect(host.previewActive).toBe(true)
      expect(host.previewDocumentHTML).toBe(source)
      await host.openLiveReplay()
      expect(host.previewDocumentHTML).toContain("First replay")
      expect(host.previewSelection).toBe(selection)
      const reader = host.replayReader, close = vi.spyOn(reader, "close")
      await host.openLiveReplay()
      expect(host.replayReader).toBe(reader)
      expect(host.previewDocumentHTML).toContain("First replay")
      expect(close).not.toHaveBeenCalled()
      await host.openLiveReplay()
      expect(close).toHaveBeenCalledOnce()
      expect(host.previewDocumentHTML).toContain("Second replay")
      expect(host.previewSelection).toBe(selection)
      await host.exitPreview(false)
    }
    finally { editor.remove() }
  })

  it("does not open a replay if preview is closed while the picker is pending", async () => {
    vi.stubGlobal("Worker", ReplayTestWorker)
    const {editor} = await mountEditor(), host = editor as any
    const replay = {format: "webwriter-live-replay" as const, startedAt: 1, endedAt: 2, baseHTML: "<p>Replay</p>", learners: [], steps: [], feedback: []}
    const file = await createLiveSessionReplayFile(replay)
    let resolvePicker!: (handles: unknown[]) => void
    vi.stubGlobal("showOpenFilePicker", vi.fn(() => new Promise(resolve => { resolvePicker = resolve })))
    try {
      await host.enterPreview()
      host.replaySizeWarning = true
      const opening = host.openLiveReplay()
      await host.exitPreview(false)
      resolvePicker([{getFile: async () => file}])
      await opening
      expect(host.previewActive).toBe(false)
      expect(host.replayActive).toBe(false)
      expect(host.replaySizeWarning).toBe(false)
    }
    finally { editor.remove() }
  })

  it.each([[256 * 1024 * 1024, false], [256 * 1024 * 1024 + 1, true]])("warns without blocking replay playback for a file of %s bytes", async (size, warning) => {
    vi.stubGlobal("Worker", ReplayTestWorker)
    const {editor} = await mountEditor()
    const host = editor as any
    const replay = {format: "webwriter-live-replay" as const, startedAt: 1, endedAt: 2, baseHTML: "<p>Start</p>", learners: [], steps: [], feedback: []}
    vi.spyOn(LiveSessionReplayClient.prototype, "open").mockResolvedValue(replay)
    vi.spyOn(LiveSessionReplayClient.prototype, "seek").mockResolvedValue({index: -1, stepCount: 0, revision: 1, states: []})
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([{getFile: async () => ({size})}]))
    await host.openLiveReplay()
    await editor.updateComplete
    expect(host.replayActive).toBe(true)
    expect(Boolean(editor.shadowRoot!.querySelector(".replay-size-warning"))).toBe(warning)
    if(warning) {
      expect(editor.shadowRoot!.querySelector(".replay-size-warning")!.textContent).toContain("256 MiB")
      editor.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Dismiss replay size warning"]')!.click()
      await editor.updateComplete
      expect(editor.shadowRoot!.querySelector(".replay-size-warning")).toBeNull()
    }
    await host.exitPreview(false)
    expect(host.replaySizeWarning).toBe(false)
    editor.remove()
  })

  it("clears the size warning if the replay cannot be opened", async () => {
    vi.stubGlobal("Worker", ReplayTestWorker)
    const {editor} = await mountEditor()
    const host = editor as any
    vi.spyOn(LiveSessionReplayClient.prototype, "open").mockRejectedValue(new Error("Invalid replay"))
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([{getFile: async () => ({size: 256 * 1024 * 1024 + 1})}]))
    await host.openLiveReplay()
    await editor.updateComplete
    expect(host.replayActive).toBe(false)
    expect(editor.shadowRoot!.querySelector(".replay-size-warning")).toBeNull()
    editor.remove()
  })

  it("terminates replay processing if the editor is disconnected while opening", async () => {
    vi.stubGlobal("Worker", ReplayTestWorker)
    const {editor} = await mountEditor()
    const host = editor as any
    const terminate = vi.spyOn(ReplayTestWorker.prototype, "terminate")
    vi.spyOn(ReplayTestWorker.prototype, "postMessage").mockImplementation(() => {})
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([{getFile: async () => new Blob()}]))
    const opening = host.openLiveReplay()
    await vi.waitFor(() => expect(host.replayOpeningWorker).not.toBeNull())
    editor.remove()
    await opening
    expect(terminate).toHaveBeenCalledOnce()
    expect(host.replayActive).toBe(false)
  })

  it("retains the recording if the editor disconnects during replay export", async () => {
    vi.stubGlobal("Worker", ReplayTestWorker)
    const {editor} = await mountEditor()
    const host = editor as any
    host.completedLiveReplays = [{format: "webwriter-live-replay", startedAt: 1, endedAt: 2, baseHTML: "<p>Start</p>", learners: [], steps: [], feedback: []}]
    const terminate = vi.spyOn(ReplayTestWorker.prototype, "terminate")
    vi.spyOn(ReplayTestWorker.prototype, "postMessage").mockImplementation(() => {})
    vi.stubGlobal("showSaveFilePicker", vi.fn().mockResolvedValue({}))
    const saving = host.saveLiveReplay()
    await vi.waitFor(() => expect(host.replaySavingWorker).not.toBeNull())
    editor.remove()
    await saving
    expect(terminate).toHaveBeenCalledOnce()
    expect(host.completedLiveReplays).toHaveLength(1)
  })

  it("restores replay checkpoints when seeking between chunks", async () => {
    vi.stubGlobal("Worker", ReplayTestWorker)
    const {editor} = await mountEditor()
    const host = editor as any
    const replay = {format: "webwriter-live-replay" as const, startedAt: 1000, endedAt: 90000, baseHTML: "<p>Start</p>",
      learners: [{id: "ada", name: "Ada", color: "red", firstSeen: 1000, lastSeen: 90000, connected: false}],
      steps: [2000, 34000, 66000].map((time, index) => ({id: String(index), time, learner: "ada", kind: "pointer" as const, pointer: {x: index / 10, y: 0}})), feedback: []}
    const file = await createLiveSessionReplayFile(replay)
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([{getFile: async () => file}]))
    try {
      await host.openLiveReplay()
      expect(host.liveSteps).toHaveLength(0)
      await host.seekLiveSession(new CustomEvent("live-session-seek", {detail: {time: 1}}))
      expect(host.liveSteps).toHaveLength(0)
      expect(host.liveStatesAtStep.get("ada").pointer.x).toBe(0)
      const read = host.replayReader.seek.bind(host.replayReader)
      let release!: () => void
      const delayed = new Promise<void>(resolve => { release = resolve })
      vi.spyOn(host.replayReader, "seek").mockImplementation(async (...args: unknown[]) => {
        const [time, revision] = args as [number, number]
        if(time === 66000) await delayed
        return read(time, revision)
      })
      const later = host.seekLiveSession(new CustomEvent("live-session-seek", {detail: {time: 65}}))
      await host.seekLiveSession(new CustomEvent("live-session-seek", {detail: {time: 33}}))
      release(); await later
      expect(host.liveStatesAtStep.get("ada").pointer.x).toBe(0.1)
      expect(host.liveStreamTime).toBe(33)
      await host.seekLiveSession(new CustomEvent("live-session-seek", {detail: {time: 33}}))
      expect(host.liveSteps).toHaveLength(0)
      expect(host.liveStatesAtStep.get("ada").pointer.x).toBe(0.1)
      await host.seekLiveSession(new CustomEvent("live-session-seek", {detail: {time: 1}}))
      expect(host.liveSteps).toHaveLength(0)
      expect(host.liveStatesAtStep.get("ada").pointer.x).toBe(0)
    }
    finally { await host.exitPreview(false); editor.remove() }
  })

  it("restores learner documents, widget state and feedback when jumping to a later checkpoint", async () => {
    vi.stubGlobal("Worker", ReplayTestWorker)
    const {editor} = await mountEditor()
    const host = editor as any
    const recorder = new IncrementalPreviewRecorder("<p>First</p>")
    const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
    const replay = {format: "webwriter-live-replay" as const, startedAt: 0, endedAt: 90000, baseHTML: "<p>Start</p>",
      learners: [{id: "ada", name: "Ada", color: "red", firstSeen: 0, lastSeen: 90000, connected: false}],
      steps: [
        {id: "a", learner: "ada", time: 1000, kind: "document" as const, htmlCheckpoint: encode(recorder.checkpoint())},
        {id: "b", learner: "ada", time: 32000, kind: "document" as const, htmlUpdate: encode(recorder.capture("<p>Second</p>")!), widgets: [{id: "quiz", state: {answer: 3}}], scroll: {top: 120}},
        {id: "c", learner: "ada", time: 64000, kind: "document" as const, htmlUpdate: encode(recorder.capture("<p>Third</p>")!)},
      ], feedback: [{id: "feedback", participant: "ada", time: 30000, text: "Good"}]}
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([{getFile: async () => createLiveSessionReplayFile(replay)}]))
    try {
      await host.openLiveReplay()
      await host.seekLiveSession(new CustomEvent("live-session-seek", {detail: {time: 64}}))
      expect(host.liveSteps).toHaveLength(0)
      expect(host.liveStreamStep).toBe(1)
      expect(host.liveStatesAtStep.get("ada")).toMatchObject({html: "<p>Third</p>", widgets: [{id: "quiz", state: {answer: 3}}], scroll: {top: 120}})
      expect(host.liveFeedback).toEqual([expect.objectContaining({text: "Good"})])
      await host.seekLiveSession(new CustomEvent("live-session-seek", {detail: {time: 1}}))
      expect(host.liveStatesAtStep.get("ada").html).toBe("<p>First</p>")
      expect(host.liveFeedback).toEqual([])
    }
    finally { await host.exitPreview(false); recorder.destroy(); editor.remove() }
  })

  it("opens a replay through a file input when the browser has no file picker", async () => {
    vi.stubGlobal("Worker", ReplayTestWorker)
    const {editor} = await mountEditor()
    const host = editor as any
    const replay = {format: "webwriter-live-replay", startedAt: 1, endedAt: 2,
      baseHTML: "<p>Original</p>", learners: [], steps: [], feedback: []}
    vi.stubGlobal("showOpenFilePicker", undefined)
    const input = vi.spyOn(host, "pickFileInput").mockResolvedValue(await createLiveSessionReplayFile(replay as any))
    await host.openLiveReplay()
    expect(input).toHaveBeenCalledWith(".wwreplay")
    expect(host.replayActive).toBe(true)
    await host.exitPreview(false)
    editor.remove()
  })

  it("does not apply a pending stop confirmation to a replacement live session", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    await host.enterPreview()
    await host.toggleLiveSession(new CustomEvent("live-session-toggle", {detail: {enabled: true}}))
    const pendingExit = host.exitPreview()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const dialog = ribbon.shadowRoot!.querySelector<HTMLDialogElement>("#live-session-stop-dialog")!
    await vi.waitFor(() => expect(dialog.open).toBe(true))
    host.disposeLiveSession()
    await host.toggleLiveSession(new CustomEvent("live-session-toggle", {detail: {enabled: true}}))
    const replacement = host.liveSession as LiveSession
    dialog.querySelector<HTMLButtonElement>(".primary")!.click()
    await pendingExit
    expect(host.liveSession).toBe(replacement)
    expect(replacement.status).toBe("connected")
    expect(host.previewActive).toBe(true)
    host.disposeLiveSession()
  })

  it("warns before unloading a clean document during a live session and clears the guard after stopping", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.fileDirty = false
    await host.enterPreview()
    await host.toggleLiveSession(new CustomEvent("live-session-toggle", {detail: {enabled: true}}))
    const session = host.liveSession as LiveSession
    const beforeUnload = new Event("beforeunload", {cancelable: true})
    window.dispatchEvent(beforeUnload)
    expect(beforeUnload.defaultPrevented).toBe(true)
    expect(session.status).toBe("connected")
    host.disposeLiveSession()
    const afterStop = new Event("beforeunload", {cancelable: true})
    window.dispatchEvent(afterStop)
    expect(afterStop.defaultPrevented).toBe(false)
  })

  it.each(["local", "git"] as const)("shares embedded %s widget sources with live learners without changing the editor runtime", async kind => {
    const bundle = vi.spyOn(offlineBundler, "bundleOfflineModules").mockResolvedValue({js: 'customElements.define("webwriter-demo", class extends HTMLElement {})', css: "webwriter-demo {display: block}"})
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const base = kind === "local" ? `${location.origin}${LOCAL_PACKAGE_ROUTE_PREFIX}fixture/` : `${location.origin}/api/developer-packages/git/fixture/`
    const script = `${base}widget.js?revision=2`
    const style = `${base}widget.css?revision=2`
    host.installedPackages = [{...demoPackage, scripts: [script], styles: [style],
      ...(kind === "git" ? {developerSource: {kind, repository: "https://example.com/widget.git", ref: "main", path: "", commit: "abc"}} : {})}]
    const authoredHTML = '<section><!--keep--><webwriter-demo></webwriter-demo></section>'
    iframe.contentDocument!.body.innerHTML = authoredHTML
    await host.enterPreview()
    await host.toggleLiveSession(new CustomEvent("live-session-toggle", {detail: {enabled: true}}))
    const session = host.liveSession as LiveSession
    const learner = new LiveSession({id: session.id, role: "learner"})
    try {
      expect(bundle).toHaveBeenCalledOnce()
      expect(session.previewDependencies!.packages[0].scripts[0]).toMatch(/^data:text\/javascript/)
      const source = new DOMParser().parseFromString(learner.baseHTML!, "text/html")
      const html = host.preparePreviewDocument(source, learner.previewDependencies)
      expect(html).not.toContain(LOCAL_PACKAGE_ROUTE_PREFIX)
      expect(html).not.toContain(script)
      expect(html).not.toContain(style)
      expect(html).toContain("data:text/javascript")
      expect(html).toContain("data:text/css")
      expect(source.body.innerHTML).toBe(authoredHTML)
      expect(host.installedPackages[0].scripts).toEqual([script])
      expect(host.previewDocumentHTML).toContain(script)
    }
    finally { learner.destroy(); host.disposeLiveSession() }
  })

  it("sends only visible subtrees to participants and keeps host widget paths aligned", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const authored = iframe.contentDocument!
    authored.body.innerHTML = '<x-widget id="private"><p id="private-child">private answer</p></x-widget><x-widget></x-widget><p id="public">Visible</p>'
    const visiblePolicy = {...emptyDistributionConfig(), permissions: ["edit" as const]}
    for(const [id, policy] of [
      ["private", {...emptyDistributionConfig(), view: false}], ["private-child", emptyDistributionConfig()], ["public", visiblePolicy],
    ] as const) {
      authored.getElementById(id)!.append(authored.createProcessingInstruction(distributionTarget, encodeDistributionConfig(policy)))
    }

    await host.enterPreview()
    await host.toggleLiveSession(new CustomEvent("live-session-toggle", {detail: {enabled: true}}))
    const session = host.liveSession as LiveSession
    const learner = new LiveSession({id: session.id, role: "learner", learner: {id: "ada", name: "Ada", color: "red"}})
    try {
      expect(learner.baseHTML?.includes("private answer")).toBe(false)
      const shared = new DOMParser().parseFromString(learner.baseHTML!, "text/html")
      expect([...shared.body.children].map(element => element.localName)).toEqual(["x-widget", "p"])
      expect(readDistributionConfigs(shared)).toEqual(new Map([[shared.getElementById("public"), visiblePolicy]]))
      expect(authored.getElementById("private")?.textContent).toBe("private answer")
      expect(host.previewDocumentHTML).toContain("private answer")

      const widget = {path: [0], html: "<x-widget>learner state</x-widget>"}
      learner.publish({kind: "widget", widgets: [widget]})
      await vi.waitFor(() => expect(host.widgetStateAtStep("[1]", "ada")).toEqual(widget))
      expect(host.widgetStateAtStep("[0]", "ada")).toBeUndefined()
      learner.publish({kind: "document", html: learner.baseHTML!.replace(">Visible<", ">Updated<")})
      expect(session.steps.at(-1)?.html).toContain(">Updated<")
    }
    finally { learner.destroy(); host.disposeLiveSession() }
  })

  it("keeps the participant document on the host and creates a peer invitation", async () => {
    vi.stubGlobal("WebSocket", class {send() {} close() {}})
    vi.spyOn(offlineBundler, "bundleOfflineModules").mockResolvedValue({js: 'customElements.define("webwriter-demo", class extends HTMLElement {})', css: "webwriter-demo {display:block}"})
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    host.installedPackages = [{...demoPackage, scripts: [`${location.origin}${LOCAL_PACKAGE_ROUTE_PREFIX}fixture/widget.js`], styles: []}]
    iframe.contentDocument!.body.innerHTML = '<webwriter-demo></webwriter-demo>'
    await host.enterPreview()
    const publishLiveSession = vi.fn()
    const previousURL = location.href, previousState = history.state
    history.replaceState({}, "", "/editor/?other=keep&liveSession=old&liveToken=old&liveServer=wss%3A%2F%2Fold.test#old-fragment")
    host.backendSession = {kind: "webwriter-dev-server", collaborationUrl: "ws://localhost:1234", user: {id: "host", name: "Host"}}
    host.backendClient = {apiBaseUrl: "http://localhost:1234/api", publishLiveSession}
    try {
      await host.toggleLiveSession(new CustomEvent("live-session-toggle", {detail: {enabled: true}}))
      expect(publishLiveSession).not.toHaveBeenCalled()
      const session = host.liveSession as LiveSession
      expect(session.baseHTML).toBeTruthy()
      expect(session.previewDependencies?.packages[0].scripts[0]).toMatch(/^data:text\/javascript/)
      const link = new URL(host.liveSessionLink)
      expect(link.pathname).toBe("/live/")
      expect(link.origin).toBe(editorFrameOrigin())
      expect([...link.searchParams].sort()).toEqual([["liveServer", "ws://localhost:1234"], ["liveSession", session.id]])
      const fragment = new URLSearchParams(link.hash.slice(1))
      expect([...fragment.keys()].sort()).toEqual(["liveKey", "liveSecret"])
      expect(fragment.get("liveKey")).toMatch(/^[A-Za-z0-9_-]{87}$/)
      expect(fragment.get("liveSecret")).toMatch(/^[A-Za-z0-9_-]{32}$/)
    }
    finally {
      host.disposeLiveSession()
      history.replaceState(previousState, "", previousURL)
    }
  })

  it("cancels live-session startup when preview ends while local widgets are bundling", async () => {
    let finish!: (value: {js: string, css: undefined}) => void
    const bundle = vi.spyOn(offlineBundler, "bundleOfflineModules").mockReturnValue(new Promise(resolve => {finish = resolve}))
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    host.installedPackages = [{...demoPackage, scripts: [`${location.origin}${LOCAL_PACKAGE_ROUTE_PREFIX}fixture/widget.js`], styles: []}]
    iframe.contentDocument!.body.innerHTML = '<webwriter-demo></webwriter-demo>'
    await host.enterPreview()
    const starting = host.toggleLiveSession(new CustomEvent("live-session-toggle", {detail: {enabled: true}}))
    await vi.waitFor(() => expect(bundle).toHaveBeenCalledOnce())
    await host.toggleLiveSession(new CustomEvent("live-session-toggle", {detail: {enabled: true}}))
    expect(bundle).toHaveBeenCalledOnce()
    await host.exitPreview(false)
    finish({js: "register()", css: undefined})
    await starting
    expect(host.liveSessionActive).toBe(false)
    expect(host.liveSession).toBeNull()
  })

  it("loads the host widget runtime in a live learner preview independently of local installations", async () => {
    const {editor: hostEditor, iframe} = await mountEditor()
    const host = hostEditor as any
    host.installedPackages = [demoPackage]
    host.packageImportMap = {imports: {lit: "https://example.test/host-lit.js"}}
    const authoredHTML = '<section><!--keep--><webwriter-demo><script type="application/json">{"answer":1}</script></webwriter-demo></section>'
    iframe.contentDocument!.body.innerHTML = authoredHTML
    await host.enterPreview()
    host.toggleLiveSession(new CustomEvent("live-session-toggle", {detail: {enabled: true}}))
    const session = host.liveSession as LiveSession
    expect(session.previewDependencies).toEqual({packages: [demoPackage], importMap: host.packageImportMap})
    const {editor} = await mountEditor()
    const learnerEditor = editor as any
    learnerEditor.installedPackages = [{...demoPackage, scripts: ["https://example.test/learner-widget.js"]}]
    learnerEditor.packageImportMap = {imports: {lit: "https://example.test/learner-lit.js"}}
    const learner = new LiveSession({id: session.id, role: "learner"})
    try {
      learnerEditor.connectLiveSession(learner, "learner")
      const preview = new DOMParser().parseFromString(learnerEditor.previewDocumentHTML, "text/html")
      expect([...preview.querySelectorAll("script[src]")].map(script => script.getAttribute("src"))).toEqual(demoPackage.scripts)
      expect(preview.querySelector('link[rel="stylesheet"]')!.getAttribute("href")).toBe(demoPackage.styles[0])
      expect(JSON.parse(preview.getElementById(packageDependencies.packageImportMapId)!.textContent!)).toEqual(host.packageImportMap)
      expect(preview.querySelectorAll('meta[http-equiv="Content-Security-Policy"]')).toHaveLength(1)
      expect(preview.querySelector("#webwriter-scoped-registry")).not.toBeNull()
      expect(preview.body.innerHTML).toBe(authoredHTML)
      expect(learnerEditor.installedPackages[0].scripts).toEqual(["https://example.test/learner-widget.js"])
    }
    finally { learnerEditor.disposeLiveSession(); host.disposeLiveSession() }
  })

  it("advances an idle timeline, holds a paused position, and resumes from a rewind", async () => {
    const {editor} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!.click()
    await editor.updateComplete
    const controls = editor.shadowRoot!.querySelector<LiveSessionControls>("live-session-controls")!
    vi.useFakeTimers()
    try {
      ;(editor as unknown as {resetLivePlayback(): void}).resetLivePlayback()
      await vi.advanceTimersByTimeAsync(3000)
      await editor.updateComplete
      expect(controls.currentTime).toBe(3)
      expect(controls.currentTime).toBe(controls.duration)
      controls.dispatchEvent(new Event("live-session-pause"))
      await vi.advanceTimersByTimeAsync(2000)
      await editor.updateComplete
      expect(controls.currentTime).toBe(3)
      expect(controls.duration).toBe(5)
      controls.dispatchEvent(new CustomEvent("live-session-seek", {detail: {time: 1}}))
      controls.dispatchEvent(new Event("live-session-play"))
      await vi.advanceTimersByTimeAsync(1000)
      await editor.updateComplete
      expect(controls.currentTime).toBeCloseTo(2)
      expect(controls.duration).toBe(6)
      controls.dispatchEvent(new CustomEvent("live-session-seek", {detail: {time: 6}}))
      controls.dispatchEvent(new Event("live-session-play"))
      await vi.advanceTimersByTimeAsync(1000)
      await editor.updateComplete
      expect(controls.currentTime).toBe(7)
      expect(controls.currentTime).toBe(controls.duration)
      editor.remove()
    }
    finally { vi.useRealTimers() }
  })

  it("returns rewound playback to the newest learner state and follows the growing edge", async () => {
    const {editor} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!.click()
    await editor.updateComplete
    const controls = editor.shadowRoot!.querySelector<LiveSessionControls>("live-session-controls")!
    const host = editor as any
    vi.useFakeTimers()
    try {
      ;(editor as unknown as {resetLivePlayback(): void}).resetLivePlayback()
      const startedAt = host.liveStreamStartedAt
      host.liveSteps = [
        {id: "first", time: startedAt + 1000, learner: "learner-ada", cursor: {x: 0.1, y: 0.2}},
        {id: "latest", time: startedAt + 4000, learner: "learner-ada", cursor: {x: 0.8, y: 0.9}},
      ]
      await vi.advanceTimersByTimeAsync(4000)
      await editor.updateComplete
      controls.dispatchEvent(new Event("live-session-pause"))
      controls.dispatchEvent(new CustomEvent("live-session-seek", {detail: {time: 1}}))
      expect(host.liveStreamStep).toBe(1)

      controls.dispatchEvent(new Event("live-session-return-to-live"))
      await editor.updateComplete
      expect(controls.playing).toBe(true)
      expect(controls.currentTime).toBe(4)
      expect(host.liveStreamStep).toBe(2)
      expect(host.liveStatesAtStep.get("learner-ada")?.cursor).toEqual({x: 0.8, y: 0.9})

      host.liveSteps.push({id: "newest", time: startedAt + 5000, learner: "learner-ada", cursor: {x: 0.4, y: 0.6}})
      await vi.advanceTimersByTimeAsync(1000)
      await editor.updateComplete
      expect(controls.currentTime).toBe(5)
      expect(host.liveStreamStep).toBe(3)
      expect(host.liveStatesAtStep.get("learner-ada")?.cursor).toEqual({x: 0.4, y: 0.6})
    }
    finally { editor.remove(); vi.useRealTimers() }
  })

  it("reconstructs incremental learner documents while seeking backwards and forwards", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const recorder = new IncrementalPreviewRecorder("<p>Start</p>")
    const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
    try {
      const checkpoint = encode(recorder.checkpoint())
      const update = encode(recorder.capture("<p>Edited 😀</p>")!)
      host.liveSteps = [
        {id: "one", learner: "ada", time: 1, kind: "document", htmlCheckpoint: checkpoint},
        {id: "two", learner: "ada", time: 2, kind: "document", htmlUpdate: update},
      ]
      expect(host.statesAtLiveStep(2).get("ada").html).toBe("<p>Edited 😀</p>")
      expect(host.statesAtLiveStep(1).get("ada").html).toBe("<p>Start</p>")
      expect(host.statesAtLiveStep(2).get("ada").html).toBe("<p>Edited 😀</p>")
    }
    finally { recorder.destroy(); editor.remove() }
  })

  it("keeps every learner in the live drawer and filters their combined visualization", async () => {
    const {editor} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!.click()
    await editor.updateComplete
    await ribbon.updateComplete

    ribbon.dispatchEvent(new CustomEvent("live-session-toggle", {detail: {enabled: true}}))
    await editor.updateComplete
    await ribbon.updateComplete
    const host = (editor as unknown as {liveSession: LiveSession}).liveSession
    const learner = new LiveSession({
      id: host.id,
      role: "learner",
      learner: {id: "learner-ada", name: "Ada Lovelace", color: "#d11b60"},
    })
    try {
      learner.publish({
        kind: "document",
        html: "<p>Answer</p>",
        pointer: {x: 0.25, y: 0.4},
        scroll: {top: 300, height: 1200, viewport: 600},
        regions: [{x: 0.1, y: 0.2, width: 0.5, height: 0.1}],
      })
      await vi.waitFor(() => expect(ribbon.liveLearners[0]?.id).toBe("learner-ada"))
      await editor.updateComplete
      await ribbon.updateComplete

      const share = ribbon.shadowRoot!.querySelector<RibbonButton>(
        'ribbon-drawer[label="Learners"] ribbon-button[label="QR"]',
      )!
      expect(share.disabled).toBe(true)
      expect(ribbon.liveSessionLink).toBe("")

      const toggle = ribbon.shadowRoot!.querySelector<HTMLButtonElement>('.learner-toggle[data-learner-id="learner-ada"]')!
      expect(toggle).not.toBeNull()
      expect(toggle.getAttribute("aria-pressed")).toBe("true")
      expect(toggle.getAttribute("role")).toBeNull()
      expect(toggle.getAttribute("aria-label")).toBe("Ada Lovelace, connected")
      const overlay = editor.shadowRoot!.querySelector<LiveSessionOverlay>("live-session-overlay")!
      await overlay.updateComplete
      expect(overlay.learners).toEqual([expect.objectContaining({
        id: "learner-ada",
        cursor: {x: 0.25, y: 0.4},
        scroll: 0.5,
      })])
      expect((editor as unknown as {liveStreamStep: number}).liveStreamStep).toBe(1)

      learner.publish({kind: "widget", widgets: [{path: [0], html: '<demo-quiz><span submitted>Draft</span></demo-quiz>'}]})
      await vi.waitFor(() => expect((editor as any).liveStreamStep).toBe(2))
      expect(toggle.querySelector(".learner-submitted")).toBeNull()

      learner.publish({kind: "widget", widgets: [{path: [0], html: '<demo-quiz submitted=""></demo-quiz>'}]})
      await vi.waitFor(() => expect(toggle.querySelector(".learner-avatar .learner-submitted")).not.toBeNull())
      expect(toggle.getAttribute("aria-label")).toBe("Ada Lovelace, connected, submitted an answer")

      learner.publish({kind: "widget", widgets: [{path: [0], html: "<demo-quiz></demo-quiz>"}]})
      await vi.waitFor(() => expect(toggle.querySelector(".learner-submitted")).toBeNull())
      expect(toggle.getAttribute("aria-label")).toBe("Ada Lovelace, connected")

      toggle.click()
      await editor.updateComplete
      await ribbon.updateComplete
      expect(overlay.learners).toEqual([])

      learner.stop()
      await vi.waitFor(() => expect(ribbon.liveLearners[0]?.connected).toBe(false))
      await ribbon.updateComplete
      expect(ribbon.shadowRoot!.querySelector('.learner-toggle[data-learner-id="learner-ada"]')).not.toBeNull()
      expect(ribbon.liveLearners[0].connected).toBe(false)
    }
    finally {
      learner.destroy()
    }
  })

  it("switches a widget between learner snapshots without changing the authored editor DOM", async () => {
    const {editor, iframe} = await mountEditor()
    iframe.contentDocument!.body.innerHTML = '<demo-widget data-answer="base"></demo-widget>'
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!.click()
    await editor.updateComplete
    await ribbon.updateComplete

    const previewFrame = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.preview-frame")!
    previewFrame.dispatchEvent(new Event("load"))
    ribbon.dispatchEvent(new CustomEvent("live-session-toggle", {detail: {enabled: true}}))
    await editor.updateComplete
    await ribbon.updateComplete
    const host = (editor as unknown as {liveSession: LiveSession}).liveSession
    const learner = new LiveSession({
      id: host.id,
      role: "learner",
      learner: {id: "learner-grace", name: "Grace Hopper", color: "#2563eb"},
    })
    try {
      learner.publish({
        kind: "widget",
        widgets: [{
          path: [0],
          html: '<demo-widget data-answer="learner"></demo-widget>',
          state: {answer: "learner"},
        }],
      })

      const overlay = editor.shadowRoot!.querySelector<LiveSessionOverlay>("live-session-overlay")!
      await vi.waitFor(() => expect(overlay.widgets[0]?.learners[0]?.id).toBe("learner-grace"))
      await overlay.updateComplete
      const switcher = overlay.shadowRoot!.querySelector<HTMLSelectElement>(".widget-affordance")!
      switcher.value = "learner-grace"
      switcher.dispatchEvent(new Event("change", {bubbles: true}))
      await editor.updateComplete

      const previewWidget = previewFrame.contentDocument!.querySelector<HTMLElement>("demo-widget")!
      expect(previewWidget.getAttribute("data-answer")).toBe("learner")
      expect((previewWidget as HTMLElement & {answer?: string}).answer).toBe("learner")
      expect(iframe.contentDocument!.querySelector("demo-widget")?.getAttribute("data-answer")).toBe("base")
    }
    finally {
      learner.destroy()
    }
  })

  it.each([false, true])("runs the referee on the host preview constructor and keeps its solution out of the welcome (isolated %s)", async isolated => {
    const {editor, iframe} = await mountEditor()
    iframe.contentDocument!.body.innerHTML = `<live-dice id="dice" referee-players="1">
      <script type="application/json" slot="solution">{"key":"teacher-only"}</script></live-dice>`
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!.click()
    await editor.updateComplete
    await ribbon.updateComplete
    const frame = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.preview-frame")!
    const referee = vi.fn(() => ({board: 3, secret: "hidden roll"}))
    frame.contentWindow!.customElements.define("live-dice", class extends HTMLElement { static referee = referee })
    frame.dispatchEvent(new Event("load"))
    ribbon.dispatchEvent(new CustomEvent("live-session-toggle", {detail: {enabled: true}}))
    await editor.updateComplete
    const host = (editor as any).liveSession as LiveSession
    if(isolated) {
      const preview = frame.contentWindow!
      ;(editor as any).previewOpaque = true
      vi.spyOn(preview, "postMessage").mockImplementation((message: any, origin: any, ports?: Transferable[]) => {
        if(message.type !== "preview-frame-referee") return
        expect(origin).toBe(editorFrameOrigin())
        expect(message.bridgeNonce).toBe((editor as any).bridgeNonce)
        const reply = ports![0] as MessagePort
        void runWidgetReferee(preview.customElements, message.input).then(result => {
          reply.postMessage(result)
          reply.close()
        })
      })
      ;(editor as any).configurePreviewFrame()
    }
    const learner = new LiveSession({id: host.id, role: "learner"})
    try {
      expect(learner.baseHTML).not.toContain("teacher-only")
      expect(learner.baseHTML).toContain("referee")
      await vi.waitFor(() => expect(learner.gameView("dice")?.board).toBe(3))
      expect(referee).toHaveBeenCalledOnce()
      expect(learner.gameView("dice")).not.toHaveProperty("secret")
    }
    finally { learner.destroy() }
  })

  it("sends live widget aggregates by authored ID and respects filters, replay, and thumbnail selection", async () => {
    const {editor, iframe} = await mountEditor()
    const authored = '<live-aggregate-quiz id="quiz"><script type="application/json" slot="data">{"choice":"a"}</script></live-aggregate-quiz>'
    iframe.contentDocument!.body.innerHTML = authored
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!.click()
    await editor.updateComplete
    await ribbon.updateComplete
    const frame = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.preview-frame")!
    frame.dispatchEvent(new Event("load"))
    ribbon.dispatchEvent(new CustomEvent("live-session-toggle", {detail: {enabled: true}}))
    await editor.updateComplete
    const host = editor as any
    const session = host.liveSession as LiveSession
    // Production previews communicate with an isolated frame. Verify that
    // boundary here; the native aggregation fixture verifies the renderers.
    host.previewOpaque = true
    const post = vi.spyOn(host, "postToPreview").mockImplementation(() => {})
    vi.spyOn(frame, "contentDocument", "get").mockReturnValue(null)
    const packet = () => post.mock.calls.filter(([message]: any) => message.type === "preview-frame-aggregate").at(-1)?.[0] as any
    const learner = new LiveSession({id: session.id, role: "learner", learner: {id: "aggregate-ada", name: "Ada", color: "#2563eb"}})
    const publish = (choice: string) => learner.publish({kind: "widget", widgets: [{id: "quiz", path: [999], html: `<live-aggregate-quiz id="quiz"><script type="application/json" slot="data">{"choice":"${choice}"}</script></live-aggregate-quiz>`, data: {status: "ready", format: "json", mode: "individual", text: JSON.stringify({choice})}}]})
    const now = vi.spyOn(Date, "now")
    try {
      now.mockReturnValue(host.liveStreamStartedAt + 1000)
      publish("a")
      await vi.waitFor(() => expect(packet()?.widgets[0]?.participants[0]?.snapshot?.data.text).toBe('{"choice":"a"}'))
      expect(packet().widgets[0]).toMatchObject({id: "quiz", path: [0], view: "aggregate"})
      now.mockReturnValue(host.liveStreamStartedAt + 2000)
      publish("b")
      await vi.waitFor(() => expect(host.liveSteps).toHaveLength(2))
      expect(host.liveSteps.map((step: any) => [step.learner, step.widgets?.[0]?.data?.text])).toEqual([
        ["aggregate-ada", '{"choice":"a"}'], ["aggregate-ada", '{"choice":"b"}'],
      ])
      host.seekLiveSession(new CustomEvent("live-session-seek", {detail: {time: 2}}))
      await vi.waitFor(() => expect({time: host.liveStreamTime, duration: host.liveStreamDuration, step: host.liveStreamStep,
        text: packet()?.widgets[0]?.participants[0]?.snapshot?.data.text}).toEqual({time: 2, duration: 2, step: 2, text: '{"choice":"b"}'}))
      host.seekLiveSession(new CustomEvent("live-session-seek", {detail: {time: 1}}))
      await vi.waitFor(() => expect(packet()?.widgets[0]?.participants[0]?.snapshot?.data.text).toBe('{"choice":"a"}'))
      host.handleLiveLearnerToggle(new CustomEvent("live-learner-toggle", {detail: {id: "aggregate-ada", enabled: false}}))
      await vi.waitFor(() => expect(packet()?.widgets[0]?.participants).toHaveLength(0))
      host.handleLiveLearnerToggle(new CustomEvent("live-learner-toggle", {detail: {id: "aggregate-ada", enabled: true}}))
      host.handleLiveWidgetStateChange(new CustomEvent("live-widget-state-change", {detail: {path: "[0]", learnerId: null, view: "thumbnails"}}))
      expect(packet().widgets[0].view).toBe("thumbnails")
      host.handleLiveWidgetStateChange(new CustomEvent("live-widget-state-change", {detail: {path: "[0]", learnerId: "aggregate-ada"}}))
      expect(packet().widgets[0].view).toBe("individual")
      host.handlePreviewMessage(new MessageEvent("message", {source: frame.contentWindow, origin: window.location.origin,
        data: {bridgeNonce: host.bridgeNonce, type: "preview-frame-aggregate-options", widgets: [{path: [0], options: [{id: "count", title: "State count"}, {id: "text", title: "Explanations"}], selectedId: "count"}]}}))
      expect(host.liveAggregateOptions.get("[0]")?.options).toHaveLength(2)
      host.handleLiveWidgetStateChange(new CustomEvent("live-widget-state-change", {detail: {path: "[0]", learnerId: null, view: "aggregate", aggregateId: "text"}}))
      expect(packet().widgets[0]).toMatchObject({view: "aggregate", aggregateId: "text"})
      expect(iframe.contentDocument!.body.innerHTML).toBe(authored)
    }
    finally { now.mockRestore(); learner.destroy() }
  })

  it("renders the current selection path received from the editor bridge", async () => {
    const {editor, iframe, editorWindow} = await mountEditor()
    iframe.contentDocument!.body.innerHTML = "<blockquote><span></span><p></p></blockquote>"

    window.dispatchEvent(new MessageEvent("message", {
      data: {
        type: selectionChangeEvent,
        bridgeNonce: (editor as any).bridgeNonce,
        detail: {
          path: [
            {path: [], name: "Document", icon: "Document"},
            {
              path: [0, 1],
              name: "Paragraph",
              icon: "Paragraph",
              sections: [{path: [0], type: "blockquote", name: "Quote", icon: "Quote"}],
            },
          ],
        },
      },
      source: editorWindow,
    }))
    await editor.updateComplete

    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    await breadcrumb.updateComplete
    const buttons = Array.from(breadcrumb.shadowRoot!.querySelectorAll<HTMLButtonElement>("button.item"))

    expect(buttons.map(button => button.textContent?.trim())).toEqual([
      "Document",
      "Paragraph",
    ])
    expect(breadcrumb.shadowRoot!.querySelectorAll(".separator")).toHaveLength(1)
    expect(breadcrumb.shadowRoot!.querySelectorAll(".separator-icon svg")).toHaveLength(1)
    expect(buttons[0].parentElement?.nextElementSibling?.classList.contains("tree-toggle-separator")).toBe(true)
    expect(buttons[1].parentElement?.nextElementSibling).toBeNull()
    expect(breadcrumb.shadowRoot!.querySelectorAll(".breadcrumb-list .item-icon svg")).toHaveLength(2)
    const section = breadcrumb.shadowRoot!.querySelector<HTMLButtonElement>('.section-item[data-section-path="0"]')!
    expect(section.textContent).toBe("Quote")
    expect(getComputedStyle(section).fontSize).toBe("8px")
  })

  it("updates superscript positioning icons in breadcrumbs, sections, and the selected tree path", async () => {
    const {editor, iframe, editorWindow} = await mountEditor()
    iframe.contentDocument!.body.innerHTML = "<blockquote><p>Text</p></blockquote>"
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    const sendPosition = async (position?: "absolute" | "fixed" | "relative" | "sticky", mode: "document" | "canvas" | "slides" = "document") => {
      window.dispatchEvent(new MessageEvent("message", {
        data: {type: selectionChangeEvent, detail: {path: [
          {path: [], name: "Document", positionAnchor: position === "absolute" || position === "fixed"},
          {path: [0, 0], name: "Paragraph", position,
            positionAnchor: position === "relative" || position === "sticky",
            sections: [{path: [0], type: "blockquote", name: "Quote", positionAnchor: position === "absolute"}]},
        ], documentLayout: {mode, canConvert: true, zoom: 100}}},
        source: editorWindow,
      }))
      await editor.updateComplete
      await breadcrumb.updateComplete
    }

    for(const position of ["absolute", "fixed", "sticky", "relative"] as const) {
      await sendPosition(position)
      const items = breadcrumb.shadowRoot!.querySelectorAll<HTMLButtonElement>("button.item")
      const floating = position === "absolute" || position === "fixed"
      expect(items[0].querySelector("sup .icon-tabler-anchor") !== null).toBe(floating)
      expect(items[1].querySelector("sup .icon-tabler-anchor") !== null).toBe(!floating)
      expect(items[1].querySelector("sup .icon-tabler-balloon") !== null).toBe(position !== "sticky")
      expect(items[1].querySelector("sup .icons-tabler-filled") !== null).toBe(position === "relative")
      const superscript = items[1].querySelector("sup")!
      expect(superscript.previousElementSibling?.className).toBe("item-label")
      expect(getComputedStyle(superscript).transform).toBe("translateY(-4px)")
      expect(getComputedStyle(superscript.querySelector("svg")!).width).toBe("10px")
      expect(breadcrumb.shadowRoot!.querySelector(".section-item .position-anchor") !== null).toBe(position === "absolute")
    }

    breadcrumb.shadowRoot!.querySelector<HTMLButtonElement>(".separator-trigger")!.click()
    await breadcrumb.updateComplete
    expect(breadcrumb.shadowRoot!.querySelector("ribbon-menu#document-tree")).not.toBeNull()
    for(const mode of ["slides", "canvas"] as const) {
      await sendPosition("absolute", mode)
      expect(breadcrumb.shadowRoot!.querySelector(".position-icons")).toBeNull()
      expect(breadcrumb.shadowRoot!.querySelector(".item-icon")).not.toBeNull()
    }
    await sendPosition("absolute", "document")
    expect(breadcrumb.shadowRoot!.querySelector(".position-anchor")).not.toBeNull()
    expect(breadcrumb.shadowRoot!.querySelector(".position-balloon")).not.toBeNull()
    await sendPosition()
    expect(breadcrumb.shadowRoot!.querySelector(".position-icons")).toBeNull()
  })

  it("keeps ribbon drawers and navigation menus above the toolbox and its tabs", async () => {
    const {editor} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    const tabs = toolbox.shadowRoot!.querySelector<HTMLElement>(".toolbox-tabs")!
    expect(getComputedStyle(toolbox).position).toBe("relative")
    expect(getComputedStyle(tabs).position).toBe("relative")
    const toolboxLayer = Number(getComputedStyle(toolbox).zIndex)
    expect(getComputedStyle(ribbon).position).toBe("relative")
    expect(Number(getComputedStyle(ribbon).zIndex)).toBeGreaterThan(toolboxLayer)
    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[layout="elements"]')!
    drawer.collapsed = true
    await drawer.updateComplete
    drawer.openDrawer()
    await drawer.updateComplete
    expect(drawer.hasAttribute("drawer-open")).toBe(true)
    expect(Number(getComputedStyle(ribbon).zIndex)).toBeGreaterThan(toolboxLayer)
    drawer.closeDrawer()
    ribbon.expanded = false
    ribbon.menuOpen = true
    await ribbon.updateComplete
    expect(ribbon.shadowRoot!.querySelector("ribbon-menu")).not.toBeNull()
    expect(Number(getComputedStyle(ribbon).zIndex)).toBeGreaterThan(toolboxLayer)
  })

  it("renders and updates superscript float direction icons", async () => {
    const {editor, iframe, editorWindow} = await mountEditor()
    iframe.contentDocument!.body.innerHTML = "<p>Text</p>"
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    const sendFloat = async (float?: "far-left" | "far-right", floatForcedRight = false) => {
      window.dispatchEvent(new MessageEvent("message", {
        data: {type: selectionChangeEvent, detail: {path: [
          {path: [], name: "Document"},
          {path: [0], name: "Paragraph", ...(float ? {float} : {}), floatForcedRight},
        ]}},
        source: editorWindow,
      }))
      await editor.updateComplete
      await breadcrumb.updateComplete
    }

    await sendFloat("far-left")
    expect(breadcrumb.shadowRoot!.querySelector(".position-float")?.getAttribute("aria-label")).toBe("Left float")
    expect(breadcrumb.shadowRoot!.querySelector(".position-float .icon-tabler-float-left")).not.toBeNull()
    expect(getComputedStyle(breadcrumb.shadowRoot!.querySelector(".position-float svg")!).width).toBe("16px")
    await sendFloat("far-left", true)
    const info = breadcrumb.shadowRoot!.querySelector<import("./float-info").FloatInfo>("float-info")!
    expect(info).not.toBeNull()
    info.showBriefly()
    await info.updateComplete
    iframe.contentDocument!.dispatchEvent(new KeyboardEvent("keydown", {key: "a", bubbles: true}))
    expect(info.open).toBe(false)
    info.showBriefly()
    await info.updateComplete
    iframe.contentDocument!.dispatchEvent(new WheelEvent("wheel", {bubbles: true}))
    expect(info.open).toBe(false)
    await sendFloat("far-right")
    expect(breadcrumb.shadowRoot!.querySelector(".position-float")?.getAttribute("aria-label")).toBe("Right float")
    expect(breadcrumb.shadowRoot!.querySelector(".position-float .icon-tabler-float-right")).not.toBeNull()
    await sendFloat()
    expect(breadcrumb.shadowRoot!.querySelector(".position-float")).toBeNull()
  })

  it.each([
    {html: "<p>Hello</p>", rootPath: [], name: "Document"},
    {html: '<!--template-->\n<demo-widget role="document"><p>Hello</p></demo-widget>', rootPath: [2], name: "Content"},
  ])("selects the document without opening the toolbox when clicking the $name breadcrumb", async ({html, rootPath, name}) => {
    const {editor, iframe, editorWindow} = await mountEditor()
    iframe.contentDocument!.body.innerHTML = html
    const root = {path: rootPath, name, icon: "Document"}
    const select = (path: Array<{path: number[], name: string}>, nodeSelected = false) => {
      window.dispatchEvent(new MessageEvent("message", {
        data: {type: selectionChangeEvent, detail: {path, nodeSelected}},
        source: editorWindow,
      }))
    }
    const execute = vi.spyOn(editor, "execute").mockImplementation(async action => {
      if(action.type === "selectNode") select([root], true)
    })
    const breadcrumb = editor.shadowRoot!.querySelector<DomEditorBreadcrumb>("dom-editor-breadcrumb")!
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!

    for(const activeTool of [null, "Review"] as const) {
      select([root, {path: [...rootPath, 0], name: "Paragraph"}])
      toolbox.selectTool(activeTool)
      await editor.updateComplete
      await breadcrumb.updateComplete
      expect(iframe.classList.contains("root-selected")).toBe(false)

      breadcrumb.shadowRoot!.querySelector<HTMLButtonElement>("button.item")!.click()
      await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({type: "selectNode", path: rootPath}))
      await editor.updateComplete
      await toolbox.updateComplete

      expect(toolbox.activeTool).toBe(activeTool)
      expect(toolbox.documentSelected).toBe(true)
      expect(iframe.classList.contains("root-selected")).toBe(false)
      expect(toolbox.shadowRoot!.querySelector<HTMLButtonElement>('[data-tool="Edit"]')!.getAttribute("aria-label")).toBe("Edit Document")
    }
  })

  it("keeps dismissed Layouts lazy and refreshes their controls when showing a fresh document", async () => {
    const {editor} = await mountEditor(editor => Object.assign(editor, {documentLayoutsDismissed: true}))
    expect(editor.shadowRoot!.querySelector(".document-layouts-bar")).toBeNull()
    const host = editor as any
    host.documentLayoutsDismissed = false
    await editor.updateComplete
    const bar = editor.shadowRoot!.querySelector(".document-layouts-bar")!
    expect(bar).not.toBeNull()
    const panel = editor.shadowRoot!.querySelector<HTMLElement>(".document-layouts-panel")!
    expect(getComputedStyle(panel).transition).not.toContain("grid-template-rows")
    host.documentLayoutsDismissed = true
    await editor.updateComplete
    expect(panel.inert).toBe(true)
    expect(getComputedStyle(panel).gridTemplateRows).toBe("0fr")
    expect(getComputedStyle(bar).position).toBe("absolute")
    expect(getComputedStyle(bar).visibility).toBe("hidden")
    host.documentLayout = {mode: "canvas", canConvert: true, zoom: 100}
    await editor.updateComplete
    expect(bar.querySelector('[data-mode="canvas"]')!.getAttribute("aria-pressed")).toBe("false")
    host.documentLayoutsDismissed = false
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".document-layouts-bar")).toBe(bar)
    expect(getComputedStyle(bar).position).not.toBe("absolute")
    expect(getComputedStyle(bar).visibility).toBe("visible")
    expect(bar.querySelector('[data-mode="canvas"]')!.getAttribute("aria-pressed")).toBe("true")
    host.htmlPending = true
    await editor.updateComplete
    expect(Array.from(bar.querySelectorAll<HTMLButtonElement>(".layout-preset"), button => button.disabled)).toEqual([true, true, true, true])
  })

  it("offers a document-scoped theme picker in the Layouts heading", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(true)
    const picker = editor.shadowRoot!.querySelector<HTMLElement>(".document-layouts-main-heading document-theme-presets")!
    expect(picker.hasAttribute("select-only")).toBe(true)
    const styles = {"background-color": {value: "red", priority: ""}}
    picker.dispatchEvent(new CustomEvent("document-theme-apply", {detail: {styles}, bubbles: true, composed: true}))
    expect(execute).toHaveBeenCalledWith({type: "setDocumentThemeStyles", styles})
  })

  it("resets document themes through the Standard preset action", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(true)
    const toolbox = editor.shadowRoot!.querySelector<any>("dom-editor-toolbox")!
    toolbox.dispatchEvent(new CustomEvent("element-style-reset", {detail: {theme: true}, bubbles: true, composed: true}))
    const action = execute.mock.calls[0][0]
    expect(action.type).toBe("setDocumentThemeStyles")
    expect((action as any).styles).toEqual(Object.fromEntries(documentThemeProperties.map(name => [name, null])))
  })

  it.each(["focus", "pointer", "isolated focus", "isolated pointer"])("closes the Layouts theme picker on editor %s", async mode => {
    const {editor, iframe, editorWindow} = await mountEditor()
    const picker = editor.shadowRoot!.querySelector<any>(".document-layouts-main-heading document-theme-presets")!
    await picker.updateComplete
    ;(picker.shadowRoot!.querySelector(".trigger") as HTMLButtonElement).click()
    await picker.updateComplete
    expect(picker.hasAttribute("open")).toBe(true)
    if(mode.startsWith("isolated")) {
      ;(editor as any).editorOpaque = true
      window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: {type: mode.endsWith("focus") ? "editor-frame-focusin" : "editor-frame-pointerdown"}}))
      ;(editor as any).editorOpaque = false
    }
    else iframe.contentDocument!.body.dispatchEvent(new Event(mode === "focus" ? "focusin" : "pointerdown", {bubbles: true, composed: true}))
    await picker.updateComplete
    expect(picker.hasAttribute("open")).toBe(false)
    expect(picker.shadowRoot!.querySelector(".popup")).toBeNull()
  })

  it("keeps Layouts visible when a theme styles an empty document", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    await vi.waitFor(() => expect(host.dirtyTrackingReady).toBe(true))
    const doc = iframe.contentDocument!
    doc.documentElement.style.setProperty("--ww-theme-accent-1", "#397da2")
    doc.documentElement.style.setProperty("--ww-text-color", "#243746")
    doc.documentElement.style.backgroundColor = "#f7fbff"
    await vi.waitFor(() => expect(host.fileDirty).toBe(true))
    expect(host.documentLayoutsDismissed).toBe(false)
    doc.body.className = "ww-slides"
    doc.body.innerHTML = '<div class="ww-slides-viewport"><section class="ww-slide" tabindex="-1" id="slide-cbb92aae-6b1b-40f9-9d11-70108719738b"><nav class="ww-slide-directions" contenteditable="false" aria-label="Slide navigation"><a>‹</a><a>›</a></nav></section></div><nav class="ww-slides-navigation" aria-label="Slides" contenteditable="false"><a>1</a></nav>'
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(host.documentLayoutsDismissed).toBe(false)
  })

  it("selects the document and opens advanced Style options for theme customization", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(true)
    const toolbox = editor.shadowRoot!.querySelector<any>("dom-editor-toolbox")!
    const open = vi.spyOn(toolbox, "openDocumentThemeOptions")
    const picker = editor.shadowRoot!.querySelector<HTMLElement>(".document-layouts-main-heading document-theme-presets")!
    picker.dispatchEvent(new CustomEvent("document-theme-customize", {bubbles: true, composed: true}))
    await vi.waitFor(() => expect(open).toHaveBeenCalledOnce())
    expect(execute).toHaveBeenCalledWith({type: "selectNode", path: []})
  })

  it("projects document palette accents into editor controls and clears them on document changes", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const doc = new DOMParser().parseFromString('<html style="--ww-theme-accent-2: #336699"><head></head><body><p>Text</p></body></html>', "text/html")
    host.editorDocument = doc
    host.syncDocumentPalette()
    expect(editor.style.getPropertyValue("--ww-editor-color-4-0")).toBe("#336699")
    expect(editor.style.getPropertyValue("--ww-editor-color-4-1")).toBe("#d6e0eb")
    doc.documentElement.style.removeProperty("--ww-theme-accent-2")
    host.syncDocumentPalette()
    expect(editor.style.getPropertyValue("--ww-editor-color-4-0")).toBe("")
  })

  it("keeps the full-width Layouts bar in every layout and reflects live conversion availability", async () => {
    const {editor, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(true)
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true))
    for(const mode of ["document", "canvas", "slides", "board"] as const) {
      window.dispatchEvent(new MessageEvent("message", {
        data: {type: selectionChangeEvent, detail: {
          path: [{path: [], name: mode}], nodeSelected: true,
          documentLayout: {mode, canConvert: true, zoom: 100},
        }}, source: editorWindow,
      }))
      await editor.updateComplete
      const bar = editor.shadowRoot!.querySelector<HTMLElement>(".document-layouts-bar")!
      expect(bar.querySelector("h2 .document-layouts-main-title")!.textContent).toBe("Layouts")
      expect(bar.querySelector("h2 .document-layouts-combined-title")!.textContent).toBe("Layouts & Recently opened")
      const cards = Array.from(bar.querySelectorAll<HTMLButtonElement>("button[data-mode]"))
      expect(cards.map(card => card.dataset.mode)).toEqual(["document", "canvas", "slides", "board"])
      expect(cards.filter(card => card.getAttribute("aria-pressed") === "true").map(card => card.dataset.mode)).toEqual([mode])
      expect(cards.find(card => card.dataset.mode === mode)!.disabled).toBe(true)
      const next = mode === "document" ? "canvas" : "document"
      cards.find(card => card.dataset.mode === next)!.click()
      expect(execute).toHaveBeenCalledWith({type: "setDocumentLayout", mode: next, expectedMode: mode})
      await vi.waitFor(() => expect((editor as any).documentLayoutConversionCount).toBe(0))
      if(mode !== "document") {
        expect(cards.find(card => card.dataset.mode === (mode === "canvas" ? "slides" : "canvas"))!.disabled).toBe(false)
      }
    }
    expect(editor.shadowRoot!.querySelector(".document-layouts-bar")).not.toBeNull()
    expect(editor.querySelector(".document-layouts-bar")).toBeNull()
  })

  it.each([
    ["local", "<p>Opened document</p>"], ["local", "<p></p>"],
    ["backend", "<p>Opened document</p>"], ["backend", "<p></p>"],
  ])("hides Layouts when opening an existing %s document containing %s", async (storage, content) => {
    const {editor} = await mountEditor()
    const host = editor as any
    vi.spyOn(host, "waitForEditorWindow").mockResolvedValue(undefined)
    vi.spyOn(host, "rememberOpenedDocument").mockResolvedValue({id: "opened", kind: "local"})
    expect(editor.shadowRoot!.querySelector<HTMLElement>(".document-layouts-panel")!.inert).toBe(false)

    if(storage === "local") {
      const file = new File([content], "opened.html", {type: "text/html"})
      vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([{name: file.name, getFile: async () => file}]))
      await host.openDocument()
    }
    else {
      host.backendClient = {getDocument: vi.fn().mockResolvedValue({id: "opened", title: "Opened", format: "html", content})}
      await host.openBackendDocument("opened")
    }
    await editor.updateComplete

    const panel = editor.shadowRoot!.querySelector<HTMLElement>(".document-layouts-panel")!
    expect(panel.inert).toBe(true)
    expect(panel.getAttribute("aria-hidden")).toBe("true")
  })

  it("restores Layouts for a new empty document", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    vi.spyOn(host, "waitForEditorWindow").mockResolvedValue(undefined)
    await host.reloadDocument("<p>Existing document</p>")
    host.documentLayoutsManuallyDismissed = true

    await host.newDocument("document")
    await editor.updateComplete

    const panel = editor.shadowRoot!.querySelector<HTMLElement>(".document-layouts-panel")!
    expect(panel.inert).toBe(false)
    expect(panel.getAttribute("aria-hidden")).toBe("false")
    expect(new DOMParser().parseFromString(host.frameDocumentHTML, "text/html").body.innerHTML).toBe("")
  })

  it("keeps Layouts visible when synchronization reapplies the document language", async () => {
    const {editor, iframe} = await mountEditor()
    await vi.waitFor(() => expect((editor as any).dirtyTrackingReady).toBe(true))
    const root = iframe.contentDocument!.documentElement
    const revision = (editor as any).documentChangeSequence
    root.setAttribute("lang", root.getAttribute("lang")!)
    await new Promise(resolve => setTimeout(resolve, 50))
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".document-layouts-panel:not([inert])")).not.toBeNull()
    expect((editor as any).documentChangeSequence).toBe(revision)
  })

  it("ignores editor resource initialization when deciding whether to dismiss Layouts", async () => {
    const {editor, iframe} = await mountEditor()
    await vi.waitFor(() => expect((editor as any).dirtyTrackingReady).toBe(true))
    const style = iframe.contentDocument!.createElement("style")
    style.className = "◆ ◆editor-only"
    iframe.contentDocument!.head.append(style)
    await new Promise(resolve => setTimeout(resolve, 0))
    style.textContent = "p { min-height: 1em; }"
    style.setAttribute("media", "screen")
    await new Promise(resolve => setTimeout(resolve, 50))
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".document-layouts-panel:not([inert])")).not.toBeNull()
    expect((editor as any).fileDirty).toBe(false)
  })

  it("hides Layouts on the first authored edit and restores it after undoing that edit", async () => {
    const {editor, iframe} = await mountEditor()
    await vi.waitFor(() => expect((editor as any).dirtyTrackingReady).toBe(true))
    const body = iframe.contentDocument!.body
    body.innerHTML = '<p class="◆ ◆empty-selected"></p>'
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(editor.shadowRoot!.querySelector(".document-layouts-panel:not([inert]) .document-layouts-bar")).not.toBeNull()
    body.firstElementChild!.textContent = "First edit"
    await vi.waitFor(() => {
      expect((editor as any).fileDirty).toBe(true)
      expect((editor as any).documentLayoutsDismissed).toBe(true)
      expect(editor.shadowRoot!.querySelector(".document-layouts-panel:not([inert]) .document-layouts-bar")).toBeNull()
    })
    body.firstElementChild!.textContent = ""
    await new Promise(resolve => setTimeout(resolve, 0))
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".document-layouts-panel:not([inert]) .document-layouts-bar")).not.toBeNull()
  })

  it("rejects nonempty layout snapshots without cloning and still recognizes cleared content", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    await vi.waitFor(() => expect(host.dirtyTrackingReady).toBe(true))
    host.fileHandle = {}
    const body = iframe.contentDocument!.body
    body.innerHTML = '<p>Authored text</p>'.repeat(1000)
    host.fileDirty = true
    const clone = vi.spyOn(body, "cloneNode")
    host.updateDocumentLayoutsVisibility()
    expect(host.documentLayoutsDismissed).toBe(true)
    expect(clone).not.toHaveBeenCalled()
    clone.mockRestore()

    body.innerHTML = '<p><span class="◆editor-only">Editor text</span><br></p>'
    host.updateDocumentLayoutsVisibility()
    expect(host.documentLayoutsDismissed).toBe(false)
    expect(body.querySelector("span")?.textContent).toBe("Editor text")
    body.firstElementChild!.append('Authored again')
    host.updateDocumentLayoutsVisibility()
    expect(host.documentLayoutsDismissed).toBe(true)
  })

  it.each([false, true])("restores Layouts after clearing a saved document unless manually dismissed (isolated frame: %s)", async isolated => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    await vi.waitFor(() => expect(host.dirtyTrackingReady).toBe(true))
    host.fileHandle = {}
    const doc = iframe.contentDocument!
    if(isolated) {
      host.editorOpaque = true
      vi.spyOn(host, "isEditorMessage").mockReturnValue(true)
      window.dispatchEvent(new MessageEvent("message", {source: iframe.contentWindow, data: frameUpdate(host, doc)}))
    }
    const change = async (html: string) => {
      doc.body.innerHTML = html
      if(isolated) window.dispatchEvent(new MessageEvent("message", {source: iframe.contentWindow,
        data: frameUpdate(host, doc)}))
      await new Promise(resolve => setTimeout(resolve, 0))
      await editor.updateComplete
      expect(doc.body.innerHTML).toBe(html)
    }
    const panel = editor.shadowRoot!.querySelector<HTMLElement>(".document-layouts-panel")!
    for(const html of ["", '<p class="◆ ◆empty-selected"><br></p>', "<h1></h1><p><br></p>"]) {
      await change("<p>Content</p>")
      expect(panel.inert).toBe(true)
      await change(html)
      expect(panel.inert).toBe(false)
      expect(host.fileDirty).toBe(true)
    }
    for(const html of ["<custom-card></custom-card>", "<img src=\"example.png\">", "<!--keep-->", '<p id="anchor"></p>']) {
      await change(html)
      expect(panel.inert).toBe(true)
    }
    await change("")
    editor.shadowRoot!.querySelector<HTMLButtonElement>(".document-layouts-close")!.click()
    await change("<p>More content</p>")
    await change("")
    expect(panel.inert).toBe(true)
  })

})
