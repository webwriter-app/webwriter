// @vitest-environment happy-dom
import * as Y from "yjs"
import {SharedDOMDoc} from "../domdoc"
import {restoreSnapshotTextNodeRuns} from "../editor-bridge"
import type {EditorDocumentUpdate} from "../editor-document-sync"
import {emptyVersionHistoryState} from "../editor-bridge"
import {documentThemeProperties} from "../document-theme-options"
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest"
import {webcrypto} from "node:crypto"
import {IDBFactory} from "fake-indexeddb"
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

describe("DomEditor iframe setup", () => {
  it("uses the draft revision across groups and keeps the management link after ending", async () => {
    vi.stubGlobal("indexedDB", new IDBFactory())
    const {editor} = await mountEditor()
    const host = editor as any
    const original = {id: "a", version: "v1", content: "<p>Original</p>", format: "html", title: "Sheet"}
    const draftUrl = "https://cloud.test/drafts/1"
    const client = {
      apiBaseUrl: "https://cloud.test/api", session: {user: {id: "teacher"}, capabilities: ["document-set-edits"]},
      saveSetItem: vi.fn().mockResolvedValue({item: {key: "a", documentId: "copy"}, version: "v2", draftUrl}),
    }
    const session = new LiveSession({id: "set", role: "host", documentKey: "a/v1", baseHTML: original.content})
    const groups = ["intro", "review"].map(id => ({
      id, title: id, items: [{key: "a", documentId: "a", title: "Sheet", writable: false}],
    }))
    try {
      host.backendClient = client
      host.liveSession = session
      host.liveSessionRole = "host"
      host.liveSessionActive = true
      host.previewActive = true
      const set = host.documentSet = {
        manifest: {id: "set", title: "Topic", returnUrl: "https://cloud.test/my", groups},
        client, room: {webwriterSessionId: "set", documentKey: "a", joinCode: "ABCDEFGHJKLMNPQR"},
        selection: 0, pending: false, online: true, previews: new Map(), release: vi.fn(), editing: original,
      }
      const changes = {content: "<p>Revision</p>", format: "html"}
      const saving = host.saveSetDocument(changes)
      // The dialog normally clears this field on close.
      host.documentSet.editing = undefined
      await saving
      expect(client.saveSetItem).toHaveBeenCalledWith("set", "a", original, changes)
      expect(set.manifest.groups.map(group => group.items[0].documentId)).toEqual(["copy", "copy"])
      expect(set.editing).toMatchObject({id: "copy", version: "v2"})
      host.documentSet.editing = undefined
      await host.showSetItem(1)
      expect(session.documentKey).toBe("a/v2")
      expect(session.baseHTML).toContain("Revision")
      host.disposeLiveSession()
      host.previewActive = false
      editor.requestUpdate()
      await editor.updateComplete
      expect(editor.shadowRoot!.querySelector(`.set-bar a[href="${draftUrl}"]`)).toBeTruthy()
    }
    finally {
      host.documentSet = undefined
      host.backendClient = null
      if(host.liveSession) session.destroy()
      vi.unstubAllGlobals()
    }
  })

  it("switches the live document set in place and keeps the previous selection if a document fails", async () => {
    vi.stubGlobal("indexedDB", new IDBFactory())
    const {editor} = await mountEditor()
    const host = editor as any
    const session = new LiveSession({id: "set", role: "host", documentKey: "a", baseHTML: "<p>First</p>"})
    const client = {
      apiBaseUrl: "https://cloud.test/api", session: {user: {id: "teacher"}},
      getDocument: vi.fn().mockResolvedValueOnce({content: "<p>Second</p>"}).mockRejectedValueOnce(new Error("Unavailable")),
    }
    const report = vi.spyOn(host, "reportFileError").mockImplementation(() => {})
    const groups = ["a", "b", "c"].map(key => ({id: key, title: "Group " + key, notes: "Notes " + key,
      durationSec: 120, items: [{key, title: "Page " + key, documentId: key, writable: false}]}))
    try {
      host.backendClient = client
      host.documentSet = {
        manifest: {id: "set", title: "Topic", returnUrl: "https://cloud.test/my", groups},
        client, room: {webwriterSessionId: "set", documentKey: "a", joinCode: "ABCDEFGHJKLMNPQR"},
        selection: 0, pending: false, online: true, previews: new Map(), release: vi.fn(),
      }
      host.liveSession = session
      host.liveSessionRole = "host"
      host.liveSessionActive = true
      host.previewActive = true
      editor.requestUpdate()
      await editor.updateComplete
      const bar = editor.shadowRoot!.querySelector(".set-bar")!
      const select = bar.querySelector("select")!
      expect(bar.querySelector("code")!.textContent).toBe("ABCD-EFGH-JKLM-NPQR")
      expect(select.querySelectorAll("optgroup")).toHaveLength(3)
      select.selectedIndex = 1
      select.dispatchEvent(new Event("change"))
      await vi.waitFor(() => {
        expect(select.selectedIndex).toBe(1)
        expect(select.disabled).toBe(false)
      })
      expect(bar.textContent).toContain("Notes b")
      expect(bar.textContent).toContain("2 min")
      expect(session.documentKey).toBe("b")
      expect(session.baseHTML).toContain("Second")
      select.selectedIndex = 2
      select.dispatchEvent(new Event("change"))
      await vi.waitFor(() => expect(report).toHaveBeenCalledWith(new Error("Unavailable")))
      expect(select.selectedIndex).toBe(1)
      expect(session.documentKey).toBe("b")
      expect(host.liveSession).toBe(session)
    }
    finally {
      host.documentSet = undefined
      host.backendClient = null
      session.destroy()
      vi.unstubAllGlobals()
    }
  })

  it("disposes the outgoing frame listeners and pending requests before replacement", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const saveSelection = vi.spyOn(host, "saveEditorSelection")
    iframe.dispatchEvent(new Event("blur"))
    expect(saveSelection).toHaveBeenCalledOnce()

    const pending = Promise.allSettled([host.requestFrameControl("snapshot"), editor.execute({type: "removeMarks"})])
    host.resetEditorFrame()
    iframe.dispatchEvent(new Event("blur"))

    expect(saveSelection).toHaveBeenCalledOnce()
    expect(await pending).toEqual([
      {status: "rejected", reason: new Error("The editor iframe was reloaded")},
      {status: "rejected", reason: new Error("The editor iframe was reloaded")},
    ])
  })

  it("anchors update notifications to the app icon outside the authored document", async () => {
    const {editor, iframe} = await mountEditor()
    const notice = editor.shadowRoot!.querySelector<HTMLElement & {anchor: () => HTMLElement | null}>("app-update-notice")!
    const logo = editor.shadowRoot!.querySelector("app-ribbon")!.shadowRoot!.querySelector(".brand-logo")
    expect(notice).not.toBeNull()
    expect(logo).not.toBeNull()
    expect(notice.anchor()).toBe(logo)
    expect(iframe.contentDocument!.querySelector("app-update-notice")).toBeNull()
  })

  it("delegates camera, microphone and screen capture to the editing frame", async () => {
    const {iframe} = await mountEditor()
    expect(iframe.getAttribute("allow")).toBe("camera; microphone; display-capture")
  })

  it("suppresses UI context menus while preserving text fields, editable content and document menus", async () => {
    const {editor, iframe} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const search = ribbon.shadowRoot!.querySelector("package-search")!
    await (search as any).updateComplete
    const targets = [editor, editor.shadowRoot!.querySelector(".document-layouts-heading")!,
      ribbon.shadowRoot!.querySelector('[aria-label="Preview"]')!,
    ]
    for(const target of targets) {
      const menu = new MouseEvent("contextmenu", {bubbles: true, composed: true, cancelable: true})
      expect(target.dispatchEvent(menu)).toBe(false)
      expect(menu.defaultPrevented).toBe(true)
    }
    const textarea = document.createElement("textarea")
    search.shadowRoot!.append(textarea)
    for(const field of [search.shadowRoot!.querySelector("input")!, textarea]) {
      for(const readOnly of [false, true]) {
        field.readOnly = readOnly
        const menu = new MouseEvent("contextmenu", {bubbles: true, composed: true, cancelable: true})
        expect(field.dispatchEvent(menu)).toBe(true)
        expect(menu.defaultPrevented).toBe(false)
      }
    }
    for(const value of ["", "true", "plaintext-only"]) {
      const rich = document.createElement("div")
      rich.setAttribute("contenteditable", value)
      rich.innerHTML = '<span>Editable</span><span contenteditable="false">Read only UI</span>'
      search.shadowRoot!.append(rich)
      for(const target of [rich, rich.firstElementChild!]) {
        expect(target.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, composed: true, cancelable: true}))).toBe(true)
      }
      expect(rich.lastElementChild!.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, composed: true, cancelable: true}))).toBe(false)
    }
    const menu = new MouseEvent("contextmenu", {bubbles: true, composed: true, cancelable: true})
    expect(iframe.contentDocument!.body.dispatchEvent(menu)).toBe(true)
    expect(menu.defaultPrevented).toBe(false)

    editor.remove()
    const detached = new MouseEvent("contextmenu", {bubbles: true, composed: true, cancelable: true})
    expect(editor.dispatchEvent(detached)).toBe(true)
  })

  it("restores iframe hit testing after one paint while DevTools retains focus", async () => {
    const {iframe} = await mountEditor()
    vi.spyOn(document, "hasFocus").mockReturnValue(false)
    const callbacks: FrameRequestCallback[] = []
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => callbacks.push(callback))
    const cancel = vi.spyOn(window, "cancelAnimationFrame")
    window.dispatchEvent(new Event("blur"))
    await Promise.resolve()
    expect(getComputedStyle(iframe).pointerEvents).toBe("none")
    callbacks.shift()!(0)
    expect(getComputedStyle(iframe).pointerEvents).toBe("none")
    callbacks.shift()!(16)
    expect(document.hasFocus()).toBe(false)
    expect(getComputedStyle(iframe).pointerEvents).not.toBe("none")
    expect(cancel).toHaveBeenCalled()
  })

  it("restores iframe hit testing if background animation frames are suspended", async () => {
    const {iframe} = await mountEditor()
    vi.spyOn(document, "hasFocus").mockReturnValue(false)
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1)
    window.dispatchEvent(new Event("blur"))
    await Promise.resolve()
    expect(getComputedStyle(iframe).pointerEvents).toBe("none")
    await new Promise(resolve => setTimeout(resolve, 120))
    expect(document.hasFocus()).toBe(false)
    expect(getComputedStyle(iframe).pointerEvents).not.toBe("none")
  })

  it("cancels the pending cursor refresh when focus returns or the editor disconnects", async () => {
    const {editor, iframe} = await mountEditor()
    vi.spyOn(document, "hasFocus").mockReturnValue(false)
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(42)
    const cancel = vi.spyOn(window, "cancelAnimationFrame")
    window.dispatchEvent(new Event("blur"))
    await Promise.resolve()
    window.dispatchEvent(new Event("focus"))
    expect(cancel).toHaveBeenCalledWith(42)
    expect(getComputedStyle(iframe).pointerEvents).not.toBe("none")
    window.dispatchEvent(new Event("blur"))
    await Promise.resolve()
    cancel.mockClear()
    editor.remove()
    expect(cancel).toHaveBeenCalledWith(42)
    expect(iframe.classList.contains("window-inactive")).toBe(false)
  })

  it.each(["host", "frame", "bridge"])("refreshes iframe hit testing on %s window reactivation without changing its selection", async source => {
    const {editor, iframe} = await mountEditor()
    const doc = iframe.contentDocument!
    doc.body.innerHTML = '<p style="cursor: crosshair">Keep<!--comment--> this</p><demo-widget></demo-widget>'
    const text = doc.querySelector("p")!.firstChild!
    doc.getSelection()!.setBaseAndExtent(text, 1, text, 3)
    const html = doc.body.innerHTML
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false)
    const post = vi.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(() => {})
    const relay = (type: "focus" | "blur", origin = window.location.origin, nonce = (editor as any).bridgeNonce, sender = iframe.contentWindow!) => window.dispatchEvent(new MessageEvent("message", {
      origin, source: sender, data: {type: `editor-frame-window-${type}`, bridgeNonce: nonce},
    }))
    if(source === "host") window.dispatchEvent(new Event("blur"))
    else if(source === "frame") iframe.contentWindow!.dispatchEvent(new Event("blur"))
    else {
      ;(editor as any).editorOpaque = true
      relay("blur", "https://forged.example")
      relay("blur", window.location.origin, "wrong")
      relay("blur", window.location.origin, (editor as any).bridgeNonce, window)
      await Promise.resolve()
      expect(getComputedStyle(iframe).pointerEvents).not.toBe("none")
      relay("blur")
    }
    await Promise.resolve()
    expect(getComputedStyle(iframe).pointerEvents).toBe("none")
    focus.mockReturnValue(true)
    if(source === "host") window.dispatchEvent(new Event("focus"))
    else if(source === "frame") iframe.contentWindow!.dispatchEvent(new Event("focus"))
    else {
      relay("focus", "https://forged.example")
      relay("focus", window.location.origin, "wrong")
      relay("focus", window.location.origin, (editor as any).bridgeNonce, window)
      expect(getComputedStyle(iframe).pointerEvents).toBe("none")
      relay("focus")
      ;(editor as any).editorOpaque = false
    }
    expect(getComputedStyle(iframe).pointerEvents).not.toBe("none")
    expect(iframe.contentDocument).toBe(doc)
    expect(doc.body.innerHTML).toBe(html)
    expect(doc.getSelection()!.anchorNode).toBe(text)
    expect(doc.getSelection()!.anchorOffset).toBe(1)
    expect(doc.getSelection()!.focusNode).toBe(text)
    expect(doc.getSelection()!.focusOffset).toBe(3)
    expect(post.mock.calls.some(([message]) => message?.type === editorFrameControlMessage)).toBe(false)
  })

  it("keeps iframe interaction enabled when focus moves within the page or returns before blur settles", async () => {
    const {iframe} = await mountEditor()
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true)
    window.dispatchEvent(new Event("blur"))
    await Promise.resolve()
    expect(getComputedStyle(iframe).pointerEvents).not.toBe("none")
    focus.mockReturnValue(false)
    window.dispatchEvent(new Event("blur"))
    focus.mockReturnValue(true)
    window.dispatchEvent(new Event("focus"))
    await Promise.resolve()
    expect(getComputedStyle(iframe).pointerEvents).not.toBe("none")
  })

  it("removes the inactive frame state and focus listeners on disconnect, including a pending blur", async () => {
    const {editor, iframe} = await mountEditor()
    const editorWindow = iframe.contentWindow!
    vi.spyOn(document, "hasFocus").mockReturnValue(false)
    window.dispatchEvent(new Event("blur"))
    await Promise.resolve()
    expect(getComputedStyle(iframe).pointerEvents).toBe("none")
    window.dispatchEvent(new Event("blur"))
    editor.remove()
    await Promise.resolve()
    expect(iframe.classList.contains("window-inactive")).toBe(false)
    iframe.classList.add("window-inactive")
    window.dispatchEvent(new Event("focus"))
    editorWindow.dispatchEvent(new Event("focus"))
    expect(iframe.classList.contains("window-inactive")).toBe(true)
  })

  it("keeps touch input reachable while the host window lacks focus", async () => {
    const {iframe} = await mountEditor()
    vi.spyOn(document, "hasFocus").mockReturnValue(false)
    const matchMedia = window.matchMedia.bind(window)
    vi.spyOn(window, "matchMedia").mockImplementation(query => query === "(pointer: coarse)"
      ? {...matchMedia(query), matches: true} as MediaQueryList : matchMedia(query))
    window.dispatchEvent(new Event("blur"))
    await Promise.resolve()
    expect(getComputedStyle(iframe).pointerEvents).not.toBe("none")
    iframe.contentWindow!.dispatchEvent(new Event("blur"))
    await Promise.resolve()
    expect(getComputedStyle(iframe).pointerEvents).not.toBe("none")
  })

  it("relays touch targeted at the iframe without duplicating native frame input", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const post = vi.spyOn(host, "postFrameControl")
    vi.spyOn(iframe, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 300, 200))
    const touch = (type: string, target: EventTarget = iframe, pointerId = 7) => {
      const event = new PointerEvent(type, {bubbles: true, composed: true, cancelable: true,
        pointerType: "touch", pointerId, isPrimary: pointerId === 7, clientX: 30, clientY: 50, buttons: 1})
      target.dispatchEvent(event)
      return event
    }
    expect(touch("pointerdown").defaultPrevented).toBe(true)
    expect(post).toHaveBeenLastCalledWith("pointer", expect.objectContaining({event: "pointerdown", x: 20, y: 30, pointerId: 7}))
    const touchStart = new Event("touchstart", {bubbles: true, composed: true, cancelable: true})
    Object.defineProperty(touchStart, "touches", {value: [{identifier: 7}]})
    iframe.dispatchEvent(touchStart)
    expect(touchStart.defaultPrevented).toBe(false)
    touch("pointerdown", iframe, 8)
    touch("pointerup", iframe, 8)
    touch("pointermove")
    expect(post).toHaveBeenLastCalledWith("pointer", expect.objectContaining({event: "pointermove", pointerId: 7}))
    touch("pointercancel")
    const count = post.mock.calls.length
    touch("pointermove")
    touch("pointerdown", iframe.contentDocument!.body)
    expect(post.mock.calls.length).toBe(count)
    const mouse = new PointerEvent("pointerdown", {bubbles: true, pointerType: "mouse"})
    iframe.dispatchEvent(mouse)
    expect(mouse.defaultPrevented).toBe(false)
    expect(post.mock.calls.length).toBe(count)
  })

  it.each([false, true])("lets the opaque frame preserve selection before focusing (restore: %s)", async restoreSelection => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    host.editorOpaque = true
    const post = vi.spyOn(host, "postFrameControl")
    const focus = vi.spyOn(iframe, "focus")

    host.focusEditor(restoreSelection)

    expect(post).toHaveBeenCalledExactlyOnceWith("focus", {restoreSelection})
    expect(focus).not.toHaveBeenCalled()
    expect(host.savedEditorSelection).toBeNull()
  })

  it("refocuses an active graphic label without replacing its text range", async () => {
    const {editor, iframe, editorWindow} = await mountEditor()
    const graphic = {textEditingRange: iframe.contentDocument!.createRange(), focusTextInput: vi.fn()}
    Object.assign(editorWindow, {editor: {features: {graphic}}})
    const focusBody = vi.spyOn(iframe.contentDocument!.body, "focus")
    ;(editor as any).focusEditor(true)
    expect(graphic.focusTextInput).toHaveBeenCalledOnce()
    expect(focusBody).not.toHaveBeenCalled()
    expect((editor as any).savedEditorSelection).toBeNull()
  })

  it("preserves active media controls when refocusing the same-origin editor", async () => {
    const {editor, iframe, editorWindow} = await mountEditor()
    const body = iframe.contentDocument!.body
    Object.assign(editorWindow, {editor: {features: {media: {isPlaceholderInteraction: true}}}})
    const focusBody = vi.spyOn(body, "focus")
    const focusWindow = vi.spyOn(editorWindow, "focus")

    ;(editor as any).focusEditor(true)

    expect(focusWindow).toHaveBeenCalledOnce()
    expect(focusBody).not.toHaveBeenCalled()
  })

  it("clears a saved selection when there is no longer an authored selection to save", async () => {
    const {editor, iframe} = await mountEditor()
    const doc = iframe.contentDocument!
    const host = editor as any
    doc.getSelection()!.setPosition(doc.body, 0)
    host.saveEditorSelection()
    expect(host.savedEditorSelection).not.toBeNull()
    doc.getSelection()!.removeAllRanges()

    host.saveEditorSelection()

    expect(host.savedEditorSelection).toBeNull()
  })

  it("delegates captured widget focus without replacing its native input selection", async () => {
    const {editor, iframe, editorWindow} = await mountEditor()
    const body = iframe.contentDocument!.body
    const widget = iframe.contentDocument!.createElement("focus-widget")
    const input = iframe.contentDocument!.createElement("input")
    input.value = "1815"
    widget.attachShadow({mode: "open"}).append(input)
    body.replaceChildren(widget)
    const focusCapturedWidget = vi.fn(() => { input.focus(); input.select(); return true })
    Object.assign(editorWindow, {editor: {features: {
      mark: {focusWidgetText: () => false}, selection: {focusCapturedWidget},
    }}})
    const focusBody = vi.spyOn(body, "focus")

    ;(editor as any).focusEditor()
    expect(focusCapturedWidget).toHaveBeenCalledOnce()
    expect(widget.shadowRoot!.activeElement).toBe(input)
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(4)
    expect(focusBody).not.toHaveBeenCalled()
    expect((editor as any).savedEditorSelection).toBeNull()
  })

  it("preserves the first widget's breadcrumb selection when refocusing the document", async () => {
    const {editor, iframe} = await mountEditor()
    const body = iframe.contentDocument!.body
    body.innerHTML = "<interactive-widget></interactive-widget><p>after</p>"
    const selection = iframe.contentWindow!.getSelection()!
    selection.setPosition(body, 0)
    vi.spyOn(editor, "execute").mockImplementation(async () => {
      selection.setBaseAndExtent(body, 0, body, 1)
      return {update: []}
    })
    vi.spyOn(body, "focus").mockImplementation(() => selection.setPosition(body, 0))

    ;(editor as any).handleBreadcrumbItemSelect(new CustomEvent("item-select", {detail: {path: [0]}}))

    await vi.waitFor(() => expect(body.focus).toHaveBeenCalled())
    expect(selection.anchorNode).toBe(body)
    expect(selection.anchorOffset).toBe(0)
    expect(selection.focusNode).toBe(body)
    expect(selection.focusOffset).toBe(1)
    expect(selection.isCollapsed).toBe(false)
  })

  it("restores iframe focus after a package reload from inside the shadow root", async () => {
    const {editor, iframe} = await mountEditor()
    const state = editor as any
    iframe.focus()
    expect(document.activeElement).toBe(editor)
    expect(editor.shadowRoot!.activeElement).toBe(iframe)
    state.savedEditorSelection = null
    vi.spyOn(editor, "execute").mockResolvedValue({update: []})
    let finishLoading!: () => void
    vi.spyOn(state, "waitForEditorWindow").mockImplementation(() => new Promise<void>(resolve => { finishLoading = resolve }))
    const focus = vi.spyOn(state, "focusEditor")
    const reload = state.reloadEditor([])
    await vi.waitFor(() => expect(finishLoading).toBeDefined())
    iframe.blur()
    expect(focus).not.toHaveBeenCalled()
    finishLoading()
    await reload
    expect(focus).toHaveBeenCalledOnce()
    const reloadedFrame = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.editor-frame")!
    expect(reloadedFrame).not.toBe(iframe)
    expect(editor.shadowRoot!.activeElement).toBe(reloadedFrame)
  })

  it.each([true, false])("uses the snapshot's published revision during package reload (current: %s)", async current => {
    const {editor} = await mountEditor()
    const host = editor as any
    const previousRevision = host.frameRevision
    vi.spyOn(host, "waitForEditorWindow").mockResolvedValue(window)
    vi.spyOn(editor, "execute").mockImplementationOnce(async () => {
      host.documentChangeSequence++
      host.documentReplicaSequence = 2
      return {update: new Uint8Array([0]), replicaSequence: current ? 2 : 1}
    })
    if(current) await host.reloadEditor([])
    else await expect(host.reloadEditor([])).rejects.toThrow("The editor changed while loading packages")
    expect(host.frameRevision).toBe(previousRevision + Number(current))
  })

  it.each(["initial", "preview", "reload", "disconnected"])("focuses the initial selection after loading: %s", async mode => {
    const editor = new DomEditor()
    Object.assign(editor, {frameStarted: true})
    document.body.append(editor)
    await editor.updateComplete
    const iframe = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.editor-frame")!
    vi.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(() => undefined)
    const focus = vi.spyOn(editor as any, "focusEditor")
    iframe.dispatchEvent(new Event("load"))
    const paragraph = iframe.contentDocument!.createElement("p")
    iframe.contentDocument!.body.append(paragraph)
    const selection = iframe.contentWindow!.getSelection()!
    selection.setPosition(paragraph, 0)
    expect(focus).not.toHaveBeenCalled()
    if(mode === "preview") Object.assign(editor, {previewActive: true})
    if(mode === "reload") Object.assign(editor, {frameRevision: 1})
    const loaded = (editor as any).packageLoadPromise
    completePendingPackageLoad(editor)
    if(mode === "disconnected") editor.remove()
    await loaded
    if(mode === "initial") {
      expect(focus).toHaveBeenCalledOnce()
      expect(editor.shadowRoot!.activeElement).toBe(iframe)
      expect(selection.anchorNode).toBe(paragraph)
      expect(selection.anchorOffset).toBe(0)
    }
    else expect(focus).not.toHaveBeenCalled()
  })

  it("starts when catalog and local packages both finish within the 250 ms startup window", async () => {
    vi.useFakeTimers()
    try {
      const editor = new DomEditor()
      const state = editor as any
      let restore!: (packages: WebWriterPackage[]) => void
      vi.spyOn(state.localPackageManager, "restore").mockImplementation(() => new Promise(resolve => { restore = resolve }))
      const execute = vi.spyOn(editor, "execute")
      document.body.append(editor)
      await editor.updateComplete
      await vi.advanceTimersByTimeAsync(25)
      expect(editor.shadowRoot!.querySelector("iframe.editor-frame")).toBeNull()
      restore([demoPackage])
      await vi.advanceTimersByTimeAsync(0)
      await editor.updateComplete
      expect(editor.shadowRoot!.querySelector("iframe.editor-frame")).not.toBeNull()
      expect(state.installedPackages).toEqual([demoPackage])
      expect(state.frameRevision).toBe(0)
      expect(execute).not.toHaveBeenCalled()
    }
    finally { vi.useRealTimers() }
  })

  it("waits for the catalog after local packages finish", async () => {
    vi.useFakeTimers()
    try {
      const editor = new DomEditor()
      const state = editor as any
      let finishCatalog!: (packages: WebWriterPackage[]) => void
      vi.mocked(WebWriterPackageRegistry.prototype.search)
        .mockImplementationOnce(() => new Promise(resolve => { finishCatalog = resolve }))
      vi.spyOn(state.localPackageManager, "restore").mockResolvedValue([demoPackage])
      document.body.append(editor)
      await editor.updateComplete
      await vi.advanceTimersByTimeAsync(200)
      expect(editor.shadowRoot!.querySelector("iframe.editor-frame")).toBeNull()
      expect(state.installedPackages).toEqual([demoPackage])
      finishCatalog([])
      await vi.advanceTimersByTimeAsync(0)
      await editor.updateComplete
      expect(editor.shadowRoot!.querySelector("iframe.editor-frame")).not.toBeNull()
      expect(state.frameRevision).toBe(0)
    }
    finally { vi.useRealTimers() }
  })

  it("starts after 250 ms and reloads normally when packages restore later", async () => {
    vi.useFakeTimers()
    try {
      const editor = new DomEditor()
      const state = editor as any
      let restore!: (packages: WebWriterPackage[]) => void
      vi.spyOn(state.localPackageManager, "restore").mockImplementation(() => new Promise(resolve => { restore = resolve }))
      document.body.append(editor)
      await editor.updateComplete
      await vi.advanceTimersByTimeAsync(249)
      expect(editor.shadowRoot!.querySelector("iframe.editor-frame")).toBeNull()
      await vi.advanceTimersByTimeAsync(1)
      await editor.updateComplete
      expect(editor.shadowRoot!.querySelector("iframe.editor-frame")).not.toBeNull()
      const execute = vi.spyOn(editor, "execute").mockResolvedValue({update: []})
      vi.spyOn(state, "waitForEditorWindow").mockResolvedValue(window)
      restore([demoPackage])
      await vi.advanceTimersByTimeAsync(0)
      await editor.updateComplete
      expect(execute).toHaveBeenCalledWith({type: "snapshotState"})
      expect(state.installedPackages).toEqual([demoPackage])
      expect(state.frameRevision).toBe(1)
    }
    finally { vi.useRealTimers() }
  })

  it("starts immediately if package restoration fails", async () => {
    vi.useFakeTimers()
    try {
      const editor = new DomEditor()
      const state = editor as any
      vi.spyOn(state.localPackageManager, "restore").mockRejectedValue(new Error("Restoration failed"))
      document.body.append(editor)
      await vi.advanceTimersByTimeAsync(0)
      await editor.updateComplete
      expect(editor.shadowRoot!.querySelector("iframe.editor-frame")).not.toBeNull()
      expect(state.localPackageError).toBe("Restoration failed")
    }
    finally { vi.useRealTimers() }
  })

  it("ignores a disconnected startup when reconnected", async () => {
    vi.useFakeTimers()
    try {
      const editor = new DomEditor()
      const state = editor as any
      let restore!: (packages: WebWriterPackage[]) => void
      vi.spyOn(state.localPackageManager, "restore")
        .mockImplementationOnce(() => new Promise(resolve => { restore = resolve }))
        .mockImplementationOnce(() => new Promise(() => {}))
      document.body.append(editor)
      await editor.updateComplete
      await vi.advanceTimersByTimeAsync(25)
      editor.remove()
      await vi.advanceTimersByTimeAsync(250)
      expect(state.frameStarted).toBe(false)
      document.body.append(editor)
      restore([])
      await vi.advanceTimersByTimeAsync(249)
      expect(editor.shadowRoot!.querySelector("iframe.editor-frame")).toBeNull()
      await vi.advanceTimersByTimeAsync(1)
      await editor.updateComplete
      expect(editor.shadowRoot!.querySelector("iframe.editor-frame")).not.toBeNull()
    }
    finally { vi.useRealTimers() }
  })

  it("resolves only ready documented widgets into one focused proposal", async () => {
    const editor = new DomEditor()
    const state = editor as any
    state.installedPackages = [{...demoPackage, members: [{...demoPackage.members[0], tagName: "ai-ready-widget"}]}]
    state.editorWindow = window
    customElements.define("ai-ready-widget", class extends HTMLElement {})
    const execute = vi.spyOn(editor, "execute").mockResolvedValue({status: "previewing"})
    const call = {id: "widget-proposal", name: "queue_document_change", arguments: {summary: "Add an interactive exercise.", operations: [
      {type: "insert_widget", target: "read-target", position: "after", memberId: demoPackage.members[0].id, attributes: {answer: "7"}},
    ]}}
    await expect(state.handleAIEditReview("preview", call)).resolves.toMatchObject({status: "invalid", diagnostics: [
      expect.objectContaining({message: expect.stringContaining("README")}),
    ]})
    state.aiDocumentedPackages.add(`${demoPackage.name}@${demoPackage.version}/published`)
    await state.handleAIEditReview("preview", call)
    expect(execute).toHaveBeenLastCalledWith({type: "previewAIOperations", editId: call.id, summary: call.arguments.summary,
      operations: [{type: "insert_html", target: "read-target", position: "after", html: '<ai-ready-widget answer="7"></ai-ready-widget>'}], availableWidgets: ["ai-ready-widget"],
      rejectGenericSections: true, diagnostics: true,
    })
    const operation = call.arguments.operations[0]
    const useMemberId = (memberId: string) => ({...call, arguments: {...call.arguments, operations: [{...operation, memberId}]}})
    await state.handleAIEditReview("preview", useMemberId("ai-ready-widget"))
    expect(execute.mock.calls.at(-1)?.[0]).toMatchObject({
      operations: [{type: "insert_html", html: '<ai-ready-widget answer="7"></ai-ready-widget>'}],
    })
    await expect(state.handleAIEditReview("preview", useMemberId("ai-missing-widget")))
      .resolves.toMatchObject({status: "invalid", diagnostics: [{message: expect.stringContaining('The requested widget/snippet "ai-missing-widget" is unavailable.')}]})
    execute.mockClear()
    const controller = new AbortController()
    controller.abort()
    await expect(state.handleAIEditReview("preview", call, {signal: controller.signal})).rejects.toThrow()
    expect(execute).not.toHaveBeenCalled()
    state.installedPackages = []
    await expect(state.handleAIEditReview("preview", call)).resolves.toMatchObject({status: "invalid", diagnostics: [{message: expect.stringContaining("unavailable")}]})
  })

  it("reads published initialization documentation before preserving configured automaton state", async () => {
    const editor = new DomEditor(), state = editor as any
    const tagName = "ai-configured-automaton"
    customElements.define(tagName, class extends HTMLElement {})
    state.editorWindow = window
    state.installedPackages = [{...demoPackage, members: [{...demoPackage.members[0], tagName}]}]
    const nodes = "#0(-150|0);%1(0|0);2(150|0)"
    const transitions = "0-1[a];0-2[b];1-1[b];1-2[a];2-2[a,b]"
    const markdown = '# Initialization\nEncode nodes as [#][%]id(x|y) and transitions as from-to[symbols], separated by semicolons. DFAs require a transition for every symbol at every state.'
    const read = vi.spyOn(state.packageRegistry, "readPackageReadme").mockResolvedValue({status: "available", source: "published",
      packageName: demoPackage.name, version: demoPackage.version, path: "README.md", markdown})
    const execute = vi.spyOn(editor, "execute").mockResolvedValue({status: "previewing"})
    const call = {id: "automaton-proposal", name: "queue_document_change", arguments: {summary: "Add an automaton accepting ab*.", operations: [
      {type: "insert_widget", target: "body", position: "append", memberId: demoPackage.members[0].id,
        attributes: {type: "dfa", nodes, transitions}},
    ]}}
    await expect(state.handleAIEditReview("preview", call)).resolves.toMatchObject({status: "invalid", diagnostics: [{message: expect.stringContaining("README")}]})
    const docs = await state.handleAIDocumentTool({id: "docs", name: "read_widget_documentation",
      arguments: {packageName: demoPackage.name, version: demoPackage.version}})
    expect(docs.markdown).toBe(markdown)
    expect(read).toHaveBeenCalledOnce()
    await state.handleAIEditReview("preview", call)
    const proposal = execute.mock.calls.at(-1)![0] as any
    const wrapper = document.createElement("div")
    wrapper.innerHTML = proposal.operations[0].html
    expect(wrapper.firstElementChild!.getAttribute("nodes")).toBe(nodes)
    expect(wrapper.firstElementChild!.getAttribute("transitions")).toBe(transitions)
    expect(proposal.availableWidgets).toContain(tagName)
  })

  it("reads AI widget documentation only for known exact package versions", async () => {
    const editor = new DomEditor()
    const state = editor as any
    state.installedPackages = [demoPackage]
    const read = vi.spyOn(state.packageRegistry, "readPackageReadme").mockResolvedValue({
      status: "available", source: "published", packageName: demoPackage.name, version: "1.0.0", path: "README.md", markdown: "# Demo",
      startLine: 1, endLine: 1, totalLines: 1,
    })
    const signal = new AbortController().signal
    const result = await state.handleAIDocumentTool({id: "docs", name: "read_widget_documentation", arguments: {packageName: demoPackage.name, version: "1.0.0", startLine: 1}}, {signal})
    expect(result).toMatchObject({markdown: "# Demo", members: expect.arrayContaining([expect.objectContaining({id: demoPackage.members[0].id})])})
    expect(read).toHaveBeenCalledWith(demoPackage, {signal, startLine: 1, lineCount: undefined, lineOffset: undefined, maxCharacters: 3_200})
    expect(await state.handleAIDocumentTool({id: "unknown", name: "read_widget_documentation", arguments: {packageName: demoPackage.name, version: "latest"}})).toMatchObject({status: "unavailable"})
    expect(await state.handleAIDocumentTool({id: "path", name: "read_widget_documentation", arguments: {packageName: "file:///secret", version: "1.0.0"}})).toMatchObject({status: "unavailable"})
    expect(read).toHaveBeenCalledOnce()
  })
  it("points a model from invented packages and widget tags to real ones", async () => {
    const editor = new DomEditor()
    const state = editor as any
    state.settings = {...defaultAppSettings(), allowAIPackageInstall: true}
    const puzzle: WebWriterPackage = {...demoPackage, name: "@webwriter/word-puzzle", label: "Word puzzle", description: "Crosswords",
      members: [{...demoPackage.members[0], id: "@webwriter/word-puzzle@2.0.0:./widgets/webwriter-word-puzzle", tagName: "webwriter-word-puzzle", label: "Word puzzle"}]}
    state.installedPackages = [demoPackage]
    state.packages = [demoPackage, puzzle]
    vi.spyOn(state.packageRegistry, "readPackageReadme").mockResolvedValue({status: "available", source: "published", packageName: demoPackage.name,
      version: "1.0.0", path: "README.md", markdown: "# Demo", startLine: 1, endLine: 1, totalLines: 1})
    // A revision a model made up for a published package does not block its README.
    expect(await state.handleAIDocumentTool({id: "docs", name: "read_widget_documentation", arguments: {packageName: demoPackage.name, version: "1.0.0", localRevision: 0}}))
      .toMatchObject({markdown: "# Demo"})
    const unknown = await state.handleAIDocumentTool({id: "ref", name: "read_widget_reference", arguments: {packageName: "@webwriter/puzzles", version: "latest"}})
    expect(unknown).toMatchObject({status: "unavailable", message: expect.stringContaining("Similar packages: @webwriter/word-puzzle@1.0.0.")})
    const queue = (html: string) => state.handleAIEditReview("preview", {id: "turn/edit", name: "queue_document_change", arguments: {summary: "Add a puzzle.",
      operations: [{type: "insert_html", target: "body", position: "append", html}]}})
    // The frame knows only this turn's documented widgets; the host names the package or real alternatives.
    vi.spyOn(editor, "execute").mockImplementation(async (action: any) => {
      const tag = /<([a-z]+-[a-z-]+)/.exec(action.operations[0].html)![1]
      throw new Error(`Widget ${tag} is unavailable or undocumented in this turn; read its package with read_widget_reference first (list_widgets finds the package), or use native HTML`)
    })
    await expect(queue("<webwriter-crossword-puzzle></webwriter-crossword-puzzle>")).resolves.toMatchObject({status: "invalid", diagnostics: [
      expect.objectContaining({message: expect.stringContaining("Similar widgets: <webwriter-word-puzzle>")}),
    ]})
    await expect(queue("<webwriter-word-puzzle></webwriter-word-puzzle>")).resolves.toMatchObject({status: "invalid", diagnostics: [
      expect.objectContaining({message: expect.stringContaining("It belongs to the catalog package @webwriter/word-puzzle@1.0.0")}),
    ]})
    await expect(queue("<webwriter-demo></webwriter-demo>")).resolves.toMatchObject({status: "invalid", diagnostics: [
      expect.objectContaining({message: expect.stringContaining("It belongs to the installed package @webwriter/demo@1.0.0")}),
    ]})
  })

  it("reports dynamic AI widget readiness and keeps read tools on their fixed bridge actions", async () => {
    const editor = new DomEditor()
    const state = editor as any
    state.packages = [demoPackage]
    state.editorWindow = window
    const widget = (args: Record<string, unknown>) => state.listAIWidgets(args).members.find((member: {kind: string}) => member.kind === "widget")
    expect(widget({})).toMatchObject({installed: false, available: false})
    state.installedPackages = [demoPackage]
    expect(widget({})).toMatchObject({installed: true, registered: false, available: false})
    // Usable members come first: the ready snippet precedes the unregistered widget.
    expect(state.listAIWidgets({}).members.map((member: {kind: string}) => member.kind)).toEqual(["snippet", "widget"])
    if(!customElements.get("webwriter-demo")) customElements.define("webwriter-demo", class extends HTMLElement {})
    expect(widget({})).toMatchObject({available: true, version: "1.0.0"})
    state.installedPackages = []
    expect(widget({query: "demo"}).available).toBe(false)
    expect(state.listAIWidgets({query: "absent"}).members).toEqual([])
    state.packages = [demoPackage, {...demoPackage, name: "@webwriter/other", description: demoPackage.name}]
    expect(state.listAIWidgets({query: demoPackage.name}).members.map((member: {packageName: string}) => member.packageName))
      .toEqual(demoPackage.members.map(() => demoPackage.name))
    const execute = vi.spyOn(editor, "execute").mockResolvedValue({})
    await state.handleAIDocumentTool({id: "inspect", name: "inspect_elements", arguments: {type: "replaceAIDocument", selector: "p"}})
    expect(execute).toHaveBeenCalledWith({type: "inspectAIElements", selector: "p", limit: 8}, {})
  })

  it("finds widgets by their English description and topic keywords in a localized catalog", async () => {
    const editor = new DomEditor()
    const state = editor as any
    state.packages = [{...demoPackage, name: "@webwriter/pages", description: "Zeige Inhalte als Folien und Registerkarten.",
      keywords: ["webwriter-widget", "widget-allows-touch-input", "pagination"],
      editingConfig: {".": {description: {_: "Present content as slides and tabs.", de: "Zeige Inhalte als Folien und Registerkarten."}}},
      members: demoPackage.members.map(member => ({...member, label: "Seiten"}))}]
    expect(state.listAIWidgets({query: "tabs"}).total).toBeGreaterThan(0)
    expect(state.listAIWidgets({query: "pagination"}).total).toBeGreaterThan(0)
    expect(state.listAIWidgets({query: "Registerkarten"}).total).toBeGreaterThan(0)
    // Keywords that describe how a widget works are not topics.
    expect(state.listAIWidgets({query: "touch"}).total).toBe(0)
  })

  it("pages detailed editor capabilities and narrows a style lookup to the requested properties", async () => {
    const editor = new DomEditor()
    const state = editor as any
    const elements = Object.fromEntries(Array.from({length: 16}, (_, index) =>
      [`test-${index}`, {description: "Capability detail. ".repeat(200)}]))
    const styles = [{id: "test", label: "Test", basic: [{name: "color"}, {name: "height"}], advanced: [{name: "background-color"}]}]
    vi.spyOn(editor, "execute").mockImplementation(async action =>
      "topic" in action && action.topic === "styles" ? {categories: styles} : {elements})
    const read = (arguments_: Record<string, unknown>) => state.handleAIDocumentTool({id: "capabilities", name: "read_editor_capabilities", arguments: arguments_})
    const first = await read({topic: "elements", limit: 16})
    expect(first.nextOffset).toBeGreaterThan(0)
    expect(first.nextOffset).toBeLessThan(16)
    expect(Object.keys(first.elements)).toHaveLength(first.nextOffset)
    const next = await read({topic: "elements", offset: first.nextOffset})
    expect(Object.keys(next.elements)[0]).toBe(`test-${first.nextOffset}`)
    expect((await read({topic: "styles", query: "color"})).categories).toEqual([
      {...styles[0], basic: [{name: "color"}]},
    ])
  })

  it("routes a schema capability lookup to the versioned authoring reference", async () => {
    const editor = new DomEditor()
    const reference = await (editor as any).handleAIDocumentTool({id: "schema", name: "read_editor_capabilities",
      arguments: {topic: "schema", query: "layout:slides"}})
    expect(reference.version).toMatch(/^1-[0-9a-f]{8}$/)
    expect(reference.entries).toEqual([expect.objectContaining({kind: "layout", name: "slides", bodyClass: "ww-slides"})])
  })

  it("gives models a widget overview and a compact reference that documents a package and its parts", async () => {
    const editor = new DomEditor()
    const state = editor as any
    for(const tag of ["ai-quiz-task", "ai-quiz-option"]) if(!customElements.get(tag)) customElements.define(tag, class extends HTMLElement {})
    state.editorWindow = window
    const quizPackage: WebWriterPackage = {...demoPackage, name: "@webwriter/quiz", description: "Quiz tasks", members: [
      {...demoPackage.members[0], id: "@webwriter/quiz@1.0.0:./widgets/ai-quiz-task", tagName: "ai-quiz-task", label: "Task", insertable: false,
        editingConfig: {label: {_: "Task", de: "Aufgabe"}, group: "flow"}},
      {...demoPackage.members[0], id: "@webwriter/quiz@1.0.0:./widgets/ai-quiz-option", tagName: "ai-quiz-option", label: "Option", insertable: false},
      {...demoPackage.members[1], id: "@webwriter/quiz@1.0.0:./snippets/quiz", label: "Quiz example"},
    ]}
    state.installedPackages = [quizPackage]
    vi.spyOn(state.packageRegistry, "readPackageReadme").mockResolvedValue({status: "available", source: "published", packageName: quizPackage.name,
      version: "1.0.0", path: "README.md", startLine: 1, endLine: 9, totalLines: 9, markdown: [
        "## `AiQuizTask` (`<ai-quiz-task>`)", "A question with options.", "## Fields", "| Name | Type | Description | Default | Reflects |",
        "| `solution` (`solution`) | `string[]` | IDs of the correct options. | `[]` | ✓ |",
        "## `AiQuizOption` (`<ai-quiz-option>`)", "One option of a task.",
      ].join("\n")})
    vi.spyOn(state.packageRegistry, "fetchSnippet").mockResolvedValue(
      `<ai-quiz-task solution='["b"]'><p slot="prompt">Two plus two?</p><ai-quiz-option id="a">3</ai-quiz-option><ai-quiz-option id="b">4</ai-quiz-option></ai-quiz-task>`)

    // The overview lists only what can be inserted on its own: the snippet.
    vi.spyOn(editor, "execute").mockResolvedValue({documentModel: "DOM"})
    const context = await state.handleAIDocumentTool({id: "turn/context", name: "read_editor_capabilities", arguments: {}})
    expect(context.widgets).toEqual([{packageName: "@webwriter/quiz", version: "1.0.0", members: ["Quiz example"]}])
    expect(context.widgetCatalog).toContain("list_widgets")
    const capabilities = await state.handleAIDocumentTool({id: "turn/overview", name: "read_editor_capabilities", arguments: {}})
    expect(capabilities.widgets).toEqual([{packageName: "@webwriter/quiz", version: "1.0.0", description: "Quiz tasks",
      members: [{id: "@webwriter/quiz@1.0.0:./snippets/quiz", label: "Quiz example", kind: "snippet"}]}])
    // list_widgets drops per-locale label maps from editing metadata.
    expect(state.listAIWidgets({query: "task"}).members.find((member: {tagName?: string}) => member.tagName === "ai-quiz-task").editingConfig).toEqual({group: "flow"})
    // Search words match separately, also by stem, and the best matches come first.
    expect(state.listAIWidgets({query: "quiz option"}).members.map((member: {label: string}) => member.label)).toEqual(["Quiz example", "Option", "Task"])
    expect(state.listAIWidgets({query: "evolution simulation"}).total).toBe(0)

    const reference = await state.handleAIDocumentTool({id: "ref", name: "read_widget_reference", arguments: {packageName: "@webwriter/quiz", version: "1.0.0"}})
    // The task is hidden from the insert menu but stands alone at the top of a snippet; the option is a part.
    expect(reference).toMatchObject({status: "available", elements: [
      {tag: "ai-quiz-task", description: "A question with options.", insertedAlone: true,
        attributes: [{name: "solution", type: "string[]", description: "IDs of the correct options.", default: "[]"}]},
      {tag: "ai-quiz-option", insertedAlone: false},
    ], examples: [{snippet: "Quiz example", html: expect.stringContaining('<ai-quiz-option id="b">4</ai-quiz-option>')}]})
    // A guessed version of an installed package reads the installed one.
    expect(await state.handleAIDocumentTool({id: "ref", name: "read_widget_reference", arguments: {packageName: "@webwriter/quiz", version: "9.9.9"}}))
      .toMatchObject({status: "available", version: "1.0.0"})
    // Filters are matched either way round and without case: a label in tagName, a tag in snippet, blanks ignored.
    expect(await state.handleAIDocumentTool({id: "ref", name: "read_widget_reference", arguments: {packageName: "@webwriter/quiz", version: "1.0.0", tagName: "quiz EXAMPLE", snippet: " "}}))
      .toMatchObject({status: "available", examples: [{snippet: "Quiz example"}]})
    expect(await state.handleAIDocumentTool({id: "ref", name: "read_widget_reference", arguments: {packageName: "@webwriter/quiz", version: "1.0.0", snippet: "ai-quiz-option"}}))
      .toMatchObject({status: "available", elements: [{tag: "ai-quiz-option"}]})
    // A shortened name matches when one entry fits it; an ambiguous or unknown one leaves the package usable.
    expect(await state.handleAIDocumentTool({id: "ref", name: "read_widget_reference", arguments: {packageName: "@webwriter/quiz", version: "1.0.0", tagName: "<option>"}}))
      .toMatchObject({status: "available", elements: [{tag: "ai-quiz-option"}]})
    expect(await state.handleAIDocumentTool({id: "ref", name: "read_widget_reference", arguments: {packageName: "@webwriter/quiz", version: "1.0.0", tagName: "ai-quiz", snippet: "Quiz"}}))
      .toMatchObject({status: "available", examples: [{snippet: "Quiz example"}]})
    const unknown = await state.handleAIDocumentTool({id: "ref", name: "read_widget_reference", arguments: {packageName: "@webwriter/quiz", version: "1.0.0", tagName: "ai-survey"}})
    expect(unknown).toMatchObject({status: "available", notFound: expect.stringContaining('"ai-survey"'), snippets: ["Quiz example"],
      next: expect.stringContaining("Choose from the tags or snippets listed here")})

    // A custom elements manifest takes precedence over the README's sections;
    // the README still contributes the author's notes.
    quizPackage.manifest = {name: "@webwriter/quiz", version: "1.0.0", customElements: "custom-elements.json"}
    const manifestRead = vi.spyOn(state.packageRegistry, "readCustomElementsManifest").mockResolvedValue({modules: [{kind: "javascript-module", path: "src/task.ts",
      declarations: [{kind: "class", name: "AiQuizTask", description: "A task from the manifest.", attributes: [{name: "solution", type: {text: "string[]"}, description: "Correct option IDs."}],
        slots: [{name: "prompt", description: "The question."}]}],
      exports: [{kind: "custom-element-definition", name: "ai-quiz-task", declaration: {name: "AiQuizTask"}}]}]})
    vi.mocked(state.packageRegistry.readPackageReadme).mockResolvedValue({status: "available", source: "published", packageName: quizPackage.name,
      version: "1.0.0", path: "README.md", startLine: 1, endLine: 3, totalLines: 3,
      markdown: "<!-- webwriter:manual:start -->\nAsk one question per task.\n<!-- webwriter:manual:end -->\n## `AiQuizTask` (`<ai-quiz-task>`)\nA task from the README."})
    const fromManifest = await state.handleAIDocumentTool({id: "ref", name: "read_widget_reference", arguments: {packageName: "@webwriter/quiz", version: "1.0.0"}})
    expect(manifestRead).toHaveBeenCalledWith(quizPackage, undefined)
    expect(fromManifest).toMatchObject({status: "available", notes: "Ask one question per task.", elements: [{tag: "ai-quiz-task", description: "A task from the manifest.",
      insertedAlone: true, attributes: [{name: "solution", type: "string[]", description: "Correct option IDs."}], slots: [{name: "prompt", description: "The question."}]}]})
    // An unreadable manifest falls back to the README.
    manifestRead.mockRejectedValueOnce(new Error("offline"))
    expect((await state.handleAIDocumentTool({id: "ref", name: "read_widget_reference", arguments: {packageName: "@webwriter/quiz", version: "1.0.0"}})).elements)
      .toEqual([expect.objectContaining({tag: "ai-quiz-task", description: "A task from the README."})])
    // A long literal example spans multiple pages; notes after it still arrive.
    const longReadme = ["## `AiQuizTask` (`<ai-quiz-task>`)", "A task from the README.", ...Array.from({length: 30}, (_, index) => `Line ${index}`),
      `<ai-quiz-task>${"x".repeat(25_000)}</ai-quiz-task>`, "<!-- webwriter:manual:start -->", "Notes after a long example.", "<!-- webwriter:manual:end -->"].join("\n")
    vi.mocked(state.packageRegistry.readPackageReadme).mockImplementation(async (_summary: unknown, readOptions: {startLine?: number, lineCount?: number}) => {
      try {
        return {status: "available", source: "published", packageName: quizPackage.name, version: "1.0.0", path: "README.md", ...packageDocumentationExcerpt(longReadme, readOptions)}
      }
      catch(error) {
        if(error instanceof PackageDocumentationTooLargeError) return {status: "unavailable", source: "published", packageName: quizPackage.name, version: "1.0.0", reason: "too-large", message: error.message}
        throw error
      }
    })
    const afterLongLine = await state.handleAIDocumentTool({id: "ref", name: "read_widget_reference", arguments: {packageName: "@webwriter/quiz", version: "1.0.0"}})
    expect(afterLongLine.notes).toBe("Notes after a long example.")
    expect(afterLongLine.readme).toBeUndefined()
    const readme = await state.handleAIDocumentTool({id: "docs", name: "read_widget_documentation", arguments: {packageName: quizPackage.name, version: quizPackage.version}})
    expect(readme.markdown.length).toBeLessThanOrEqual(3_200)
    expect(readme.nextArgs).toMatchObject({packageName: quizPackage.name, version: quizPackage.version, startLine: 33})
    const nextPage = await state.handleAIDocumentTool({id: "page", name: "read_widget_documentation", arguments: readme.nextArgs})
    expect(nextPage.markdown.length).toBeLessThanOrEqual(3_200)
    expect(nextPage.nextArgs.lineOffset).toBeGreaterThan(readme.nextArgs.lineOffset)

    vi.mocked(state.packageRegistry.fetchSnippet).mockResolvedValueOnce(`<ai-quiz-task><p>${"word ".repeat(4_000)}</p></ai-quiz-task>`)
    const compact = await state.handleAIDocumentTool({id: "ref", name: "read_widget_reference", arguments: {packageName: quizPackage.name, version: quizPackage.version}})
    expect(compact).toMatchObject({status: "available", tags: expect.arrayContaining([expect.objectContaining({tag: "ai-quiz-task"})]),
      snippets: ["Quiz example"]})
    expect(compact.examples).toEqual([])

    // After the reference, the package's parts may appear in proposed markup.
    const execute = vi.spyOn(editor, "execute").mockResolvedValue({status: "previewing"})
    await state.handleAIEditReview("preview", {id: "quiz-proposal", name: "queue_document_change", arguments: {summary: "Add a task.",
      operations: [{type: "insert_html", target: "body", position: "append", html: "<ai-quiz-task></ai-quiz-task>"}]}})
    expect(execute.mock.calls.at(-1)![0]).toMatchObject({availableWidgets: ["ai-quiz-task", "ai-quiz-option"]})
    // Markup that breaks what the package's manifest declares returns to the model before any preview.
    const previews = execute.mock.calls.length
    await expect(state.handleAIEditReview("preview", {id: "quiz-invalid", name: "queue_document_change", arguments: {summary: "Add a task.",
      operations: [{type: "insert_html", target: "body", position: "append", html: '<ai-quiz-task colour="red" solution="b"></ai-quiz-task>'}]}}))
      .resolves.toMatchObject({status: "invalid", diagnostics: [expect.objectContaining({message: expect.stringContaining('<ai-quiz-task> has no attribute "colour"')})]})
    expect(execute.mock.calls.length).toBe(previews)
    await expect(state.handleAIEditReview("preview", {id: "quiz-invalid-slide", name: "queue_document_change", arguments: {summary: "Add a task.",
      operations: [{type: "replace_document", target: "body", layout: "slides", rewrite: true,
        slides: ['<ai-quiz-task colour="red"></ai-quiz-task>']}]}}))
      .resolves.toMatchObject({status: "invalid", diagnostics: [expect.objectContaining({message: expect.stringContaining('<ai-quiz-task> has no attribute "colour"')})]})
    expect(execute.mock.calls.length).toBe(previews)
    manifestRead.mockRejectedValueOnce(new Error("offline"))
    await expect(state.handleAIEditReview("preview", {id: "quiz-manifest-unavailable", name: "queue_document_change", arguments: {summary: "Add a task.",
      operations: [{type: "insert_html", target: "body", position: "append", html: '<ai-quiz-task solution="[\\"b\\"]"></ai-quiz-task>'}]}}))
      .resolves.toMatchObject({status: "invalid", diagnostics: [expect.objectContaining({message: expect.stringContaining("widget markup cannot be validated: offline")})]})
    expect(execute.mock.calls.length).toBe(previews)
    execute.mockImplementation(async (action: any) => action.type === "readAIWidgetAttributeEdits"
      ? {widgets: ['<ai-quiz-task solution="b"></ai-quiz-task>']}
      : {status: "previewing"})
    await expect(state.aiProposalWidgetProblems([
      {type: "set_attributes", target: "quiz-target", attributes: {solution: "[]"}},
      {type: "set_attributes", target: "quiz-target", attributes: {solution: "b"}},
    ]))
      .resolves.toContain("<ai-quiz-task solution>: the value must be JSON of type string[].")
  })
  it("installs catalog packages for an AI turn and removes them when the change is rejected or abandoned", async () => {
    const editor = new DomEditor()
    const state = editor as any
    state.settings = {...defaultAppSettings(), allowAIPackageInstall: true}
    const simulation: WebWriterPackage = {...demoPackage, name: "@webwriter/simulation", label: "Simulation", description: "Physics simulations",
      members: [{...demoPackage.members[0], id: "@webwriter/simulation@1.0.0:./widgets/ai-simulation", tagName: "ai-simulation", label: "Simulation"}]}
    const extras = ["one", "two", "three"].map(name => ({...simulation, name: `@webwriter/${name}`, label: name}))
    state.installedPackages = [demoPackage]
    state.packages = [demoPackage, simulation, ...extras]
    vi.spyOn(state.packageRegistry, "getPackage").mockImplementation((async (pkg: WebWriterPackage) => pkg) as any)
    const reload = vi.spyOn(state, "reloadEditor").mockImplementation((async (next: WebWriterPackage[]) => { state.installedPackages = next }) as any)
    let used = false
    const execute = vi.spyOn(editor, "execute").mockImplementation(async (action: any) => {
      if(action.type === "readAIEditorCapabilities") return {documentModel: "DOM"}
      if(action.type === "inspectAIElements") return {total: used ? 1 : 0, elements: []}
      if(action.type === "previewAIOperations") return {status: "previewing"}
      if(action.type === "rejectAIEdit") return {status: "rejected"}
      if(action.type === "acceptAIEdit") return {status: "applied"}
      if(action.type === "undoAIEdit") return {status: "undone"}
      return {}
    })
    const install = (id: string, names: string[], options: Record<string, unknown> = {}) => state.handleAIDocumentTool(
      {id, name: "install_widget_packages", arguments: {packages: names.map(packageName => ({packageName}))}}, options)
    const preview = (id: string) => state.handleAIEditReview("preview", {id, name: "queue_document_change", arguments: {summary: "Add a simulation.",
      operations: [{type: "insert_html", target: "body", position: "append", html: "<p>Simulation</p>"}]}})

    // The catalog accompanies the overview; installed packages are not repeated there.
    const overview = () => state.handleAIDocumentTool({id: "turn/overview", name: "read_editor_capabilities", arguments: {}})
    const capabilities = await overview()
    expect(capabilities.widgetCatalog.packages.map((entry: {packageName: string}) => entry.packageName)).toEqual(["@webwriter/simulation", "@webwriter/one", "@webwriter/two", "@webwriter/three"])

    // Install with progress, then the proposal carries the package and a rejection removes it.
    const progress = vi.fn()
    expect(await install("turn-1/call-1", ["@webwriter/simulation"], {progress})).toMatchObject({status: "installed",
      packages: [{packageName: "@webwriter/simulation"}], message: expect.stringContaining("Read the document again")})
    expect(progress.mock.calls.map(([message]) => message)).toEqual([
      "Installing Simulation: resolving package versions…", "Installing Simulation: linking dependencies and loading the widgets…", "Installed Simulation"])
    expect(reload).toHaveBeenLastCalledWith([demoPackage, simulation], {keepAIWork: true})
    expect(await preview("turn-1/edit-1")).toEqual({status: "previewing", packages: ["Simulation"]})
    expect(execute.mock.calls.find(([action]: any) => action.type === "previewAIOperations")![0])
      .toMatchObject({summary: "Add a simulation. Installs widget package: Simulation."})
    await state.handleAIEditReview("reject", {id: "turn-1/edit-1", name: "queue_document_change", arguments: {}})
    await vi.waitFor(() => expect(state.installedPackages).toEqual([demoPackage]))

    // A replacement proposal must wait for the rejected preview's package reload.
    await install("retry/install", ["@webwriter/simulation"])
    await preview("retry/edit")
    let finishReload!: () => void
    reload.mockImplementationOnce((async (next: WebWriterPackage[]) => {
      await new Promise<void>(resolve => { finishReload = resolve })
      state.installedPackages = next
    }) as any)
    const ready = vi.fn()
    const rejection = state.handleAIEditReview("reject", {id: "retry/edit", name: "queue_document_change", arguments: {}},
      {revising: true}).then(ready)
    await vi.waitFor(() => expect(finishReload).toBeTypeOf("function"))
    expect(ready).not.toHaveBeenCalled()
    finishReload()
    await rejection
    expect(state.installedPackages).toEqual([demoPackage])

    // A turn that ends without a proposal also removes what it installed.
    await install("turn-2/call-1", ["@webwriter/simulation"])
    state.handleAITurnEnd()
    await vi.waitFor(() => expect(state.installedPackages).toEqual([demoPackage]))

    // Accepted packages stay; after an undo, unused ones are offered for removal.
    await install("turn-3/call-1", ["@webwriter/simulation"])
    await preview("turn-3/edit-1")
    await state.handleAIEditReview("accept", {id: "turn-3/edit-1", name: "queue_document_change", arguments: {}})
    state.handleAITurnEnd()
    expect(state.installedPackages).toEqual([demoPackage, simulation])
    used = true
    expect(await state.handleAIEditReview("undo", {id: "turn-3/edit-1", name: "queue_document_change", arguments: {}})).toEqual({status: "undone"})
    used = false
    expect(await state.handleAIEditReview("undo", {id: "turn-3/edit-1", name: "queue_document_change", arguments: {}}))
      .toEqual({status: "undone", unusedPackages: [{name: "@webwriter/simulation", label: "Simulation"}]})
    expect(await state.handleAIEditReview("remove-packages", {id: "turn-3/edit-1", name: "queue_document_change", arguments: {}})).toEqual({status: "removed"})
    expect(state.installedPackages).toEqual([demoPackage])

    // At most three per turn, and cancelling during the reload takes the package out again.
    expect(await install("turn-4/call-1", ["@webwriter/one", "@webwriter/two", "@webwriter/three"])).toMatchObject({status: "installed"})
    expect(await install("turn-4/call-2", ["@webwriter/simulation"])).toMatchObject({status: "unavailable", message: expect.stringContaining("at most 3")})
    state.handleAITurnEnd()
    await vi.waitFor(() => expect(state.installedPackages).toEqual([demoPackage]))
    const controller = new AbortController()
    reload.mockImplementationOnce((async (next: WebWriterPackage[]) => { state.installedPackages = next; controller.abort(new DOMException("Stopped", "AbortError")) }) as any)
    await expect(install("turn-5/call-1", ["@webwriter/simulation"], {signal: controller.signal})).rejects.toThrow("Stopped")
    expect(state.installedPackages).toEqual([demoPackage])
    expect(state.aiTurnInstalls.size).toBe(0)

    // Unknown packages are refused, and the setting turns installation off entirely.
    expect(await install("turn-6/call-1", ["left-pad"])).toMatchObject({status: "unavailable"})
    state.settings = {...state.settings, allowAIPackageInstall: false}
    expect(await install("turn-6/call-2", ["@webwriter/simulation"])).toMatchObject({status: "unavailable", message: expect.stringContaining("turned off")})
    expect((await overview()).widgetCatalog).toBeUndefined()
  })

  it("shows and dismisses file errors outside the authored document", async () => {
    const {editor, iframe} = await mountEditor()
    vi.spyOn(console, "error").mockImplementation(() => {})
    const listener = vi.fn()
    editor.addEventListener("file-error", listener)
    ;(editor as any).reportFileError(new Error("The disk is full"))
    await editor.updateComplete
    const alert = editor.shadowRoot!.querySelector<HTMLElement>(".file-error")!
    expect(alert.textContent).toContain("The disk is full")
    expect(listener).toHaveBeenCalledOnce()
    expect(iframe.contentDocument!.querySelector(".file-error")).toBeNull()
    alert.querySelector("button")!.click()
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".file-error")).toBeNull()
  })


  it("preserves themes, authored styles, editing attributes and isolated HTTPS embeds in preview", async () => {
    const {editor} = await mountEditor()
    const doc = new DOMParser().parseFromString('<html spellcheck="true"><head><style data-ww-theme="water">p { color: red }</style></head><body contenteditable="false"><p style="font-size: 2em">Text</p><iframe src="https://example.com/embed" sandbox="allow-same-origin allow-scripts"></iframe></body></html>', "text/html")
    const html = (editor as any).preparePreviewDocument(doc) as string
    expect(html).toContain('data-ww-theme="water"')
    expect(html).toContain("color: red")
    expect(html).toContain('contenteditable="false"')
    expect(html).toContain('spellcheck="true"')
    const preview = new DOMParser().parseFromString(html, "text/html")
    expect(preview.querySelector("iframe")!.getAttribute("sandbox")).toBe("allow-scripts allow-same-origin")
    expect(preview.querySelector('meta[http-equiv="Content-Security-Policy"]')).not.toBeNull()
  })


  it("sanitizes incoming live HTML and permits only trusted package scripts", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.installedPackages = [{...demoPackage, styles: []}]
    const parsed = new DOMParser().parseFromString('<p onclick="bad()">Keep</p><script>bad()</script><iframe srcdoc="bad"></iframe><template><img src="x" onerror="bad()"></template>', "text/html")
    const html = host.preparePreviewDocument(parsed) as string
    const preview = new DOMParser().parseFromString(html, "text/html")
    expect(preview.querySelector("[onclick], [onerror], [srcdoc]")).toBeNull()
    expect(preview.querySelector("template")!.content.querySelector("[onerror]")).toBeNull()
    expect([...preview.querySelectorAll("script")].every(script =>
      script.src && !script.textContent || script.type === "application/json")).toBe(true)
    expect(preview.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content")).toContain("strict-dynamic")
    expect(preview.querySelector("p")!.textContent).toBe("Keep")
  })


  it("warns before unloading unsaved work and removes the guard on disconnect", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const clean = new Event("beforeunload", {cancelable: true})
    window.dispatchEvent(clean)
    expect(clean.defaultPrevented).toBe(false)
    host.fileDirty = true
    const dirty = new Event("beforeunload", {cancelable: true})
    window.dispatchEvent(dirty)
    expect(dirty.defaultPrevented).toBe(true)
    editor.remove()
    const detached = new Event("beforeunload", {cancelable: true})
    window.dispatchEvent(detached)
    expect(detached.defaultPrevented).toBe(false)
  })

  it("warns before unloading while AI is thinking or has queued messages, and releases the guard after cancellation", async () => {
    const {editor} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const host = ribbon as any
    const unloadPrevented = () => {
      const event = new Event("beforeunload", {cancelable: true})
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(unloadPrevented()).toBe(false)
    host.aiBusy = true
    expect(unloadPrevented()).toBe(true)
    host.aiBusy = false
    expect(unloadPrevented()).toBe(false)
    host.queuedAIPrompts = [{prompt: "Next", chatId: "chat-1", messageId: "queued", attachments: []}]
    expect(unloadPrevented()).toBe(true)
    await ribbon.cancelAIWork()
    expect(unloadPrevented()).toBe(false)
    host.aiBusy = true
    editor.remove()
    expect(unloadPrevented()).toBe(false)
  })

  it("resumes a restarted shell from the committed document, not an unaccepted review branch", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const frameOrigin = new URL(host.frameShellURL("editor", 0)).origin
    const displayed = new Y.Doc()
    displayed.getMap("domeditor").set("document", "displayed review branch")
    const committedDoc = new Y.Doc()
    committedDoc.getMap("domeditor").set("document", "committed")
    host.installedPackages = [{...demoPackage, scripts: [], styles: []}]
    host.editorOpaque = true
    host.frameLifecycle.rememberShell(0, "11111111-1111-4111-8111-111111111111")
    vi.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(() => {})
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon") as any
    const cancel = vi.spyOn(ribbon, "cancelAIWork").mockResolvedValue(undefined)
    const restart = (instanceId: string, committed: Uint8Array | null) => {
      host.documentReplica = {doc: displayed, widgetDataDocumentId: "widget-data", destroy: vi.fn()}
      host.documentReplicaCommitted = committed
      host.handleEditorMessage(new MessageEvent("message", {origin: frameOrigin, source: iframe.contentWindow,
        data: {type: "webwriter-frame-shell-ready", kind: "editor", revision: "0", bridgeNonce: host.bridgeNonce, instanceId}}))
      const restored = new Y.Doc()
      Y.applyUpdate(restored, host.frameState.update)
      return restored.getMap("domeditor").get("document")
    }
    expect(restart("22222222-2222-4222-8222-222222222222", Y.encodeStateAsUpdate(committedDoc))).toBe("committed")
    expect(host.frameState.widgetDataDocumentId).toBe("widget-data")
    expect(host.documentReplicaCommitted).toBeNull()
    expect(cancel).toHaveBeenCalledOnce()
    // Without a displayed review branch, the replica is the committed document.
    expect(restart("33333333-3333-4333-8333-333333333333", null)).toBe("displayed review branch")
    expect(cancel).toHaveBeenCalledOnce()
  })

  it("rebootstraps a new same-revision shell from the latest authored snapshot and rejects replays", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const frameOrigin = new URL(host.frameShellURL("editor", 0)).origin
    const oldInstance = "11111111-1111-4111-8111-111111111111"
    const newInstance = "22222222-2222-4222-8222-222222222222"
    const source = new DOMParser().parseFromString(`<!doctype html>
      <html lang="fr"><head><title>Keep title</title>
        <script class="◆ ◆editor-only">bootstrap</script>
        <meta data-webwriter-editor-only=""></head><body>
        <!-- retain body comment --><webwriter-demo data-custom="keep" class="authored ◆selected" contenteditable="">
          <template><!-- retain template comment --><x-child data-template="keep"></x-child></template>
        </webwriter-demo></body></html>`, "text/html")
    host.installedPackages = [{...demoPackage, scripts: [], styles: []}]
    host.editorDocument = source
    host.editorWindow = iframe.contentWindow
    host.editorOpaque = false
    host.frameLifecycle.rememberShell(0, oldInstance)
    host.frameLifecycle.initialize(0)
    host.frameState = {update: [new Uint8Array([1])], origin: "stale"}
    host.fileDirty = true
    host.fileName = "keep.html"
    host.backendDocumentId = "keep-document-id"
    const frameRequest = host.frameLifecycle.request("stale-frame-request", () => {}, 60_000)
    const rejectExecution = vi.fn()
    host.pendingExecutions.set("stale-execution", {resolve: vi.fn(), reject: rejectExecution})
    host.editorWindow = null
    const waitingForEditor = host.waitForEditorWindow()
    host.editorWindow = iframe.contentWindow
    const post = vi.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(() => {})
    post.mockClear()
    const ready = (instanceId: string, origin = frameOrigin, eventSource: MessageEventSource | null = iframe.contentWindow) => host.handleEditorMessage(new MessageEvent("message", {
      origin,
      source: eventSource,
      data: {type: "webwriter-frame-shell-ready", kind: "editor", revision: "0", bridgeNonce: host.bridgeNonce, instanceId},
    }))

    ready(oldInstance)
    expect(post).not.toHaveBeenCalled()
    ready("not-a-uuid")
    ready(newInstance, "https://forged.example")
    ready(newInstance, frameOrigin, window)
    expect(post).not.toHaveBeenCalled()

    ready(newInstance)
    expect(post).toHaveBeenCalledTimes(1)
    const payload = post.mock.calls[0][0] as {type: string, html: string}
    expect(payload.type).toBe("webwriter-frame-document")
    expect(payload.html).toContain("<!DOCTYPE html>")
    expect(payload.html).toContain("<title>Keep title</title>")
    expect(payload.html).toContain("<!-- retain body comment -->")
    expect(payload.html).toContain("<!-- retain template comment -->")
    expect(payload.html).toContain('data-custom="keep"')
    expect(payload.html).toContain('data-template="keep"')
    const bootstrapped = new DOMParser().parseFromString(payload.html, "text/html")
    expect(bootstrapped.body.querySelector("webwriter-demo")?.getAttribute("class")).toBe("authored")
    expect(bootstrapped.querySelector('meta[data-webwriter-editor-only]')).toBeNull()
    expect(bootstrapped.querySelector('script:not([src])')?.textContent).not.toContain("bootstrap")
    expect(bootstrapped.body.querySelector("[contenteditable]")).toBeNull()
    expect(host.frameState).toBeUndefined()
    await expect(frameRequest).rejects.toThrow("The editor iframe was reloaded")
    expect(rejectExecution).toHaveBeenCalledWith(expect.any(Error))
    await expect(waitingForEditor).rejects.toThrow("The editor iframe was reloaded")
    expect(host.pendingExecutions.size).toBe(0)
    expect(host.fileDirty).toBe(true)
    expect(host.fileName).toBe("keep.html")
    expect(host.backendDocumentId).toBe("keep-document-id")

    ready(newInstance)
    expect(post).toHaveBeenCalledTimes(1)
    const initialize = vi.spyOn(host, "initializeEditorFrame").mockImplementation(() => {})
    host.handleEditorMessage(new MessageEvent("message", {
      origin: frameOrigin,
      source: iframe.contentWindow,
      data: {type: "webwriter-editor-frame-ready", bridgeNonce: host.bridgeNonce},
    }))
    expect(initialize).toHaveBeenCalledWith(iframe)
  })


  it.each([
    ["local", "body"], ["development-server", "body"],
    ["local", "template"], ["development-server", "template"],
  ])("keeps %s saves dirty after %s edits and excludes overlapping file actions", async (storageLocation, target) => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    host.storageLocation = storageLocation
    if(storageLocation === "development-server") {configureCloudStorage(host); host.backendDocumentId = "saved"}
    const template = iframe.contentDocument!.createElement("template")
    iframe.contentDocument!.body.append(template)
    await new Promise(resolve => setTimeout(resolve, 0))
    const draft = seedRecoveryDraft(editor)
    const remove = vi.spyOn(documentRecoveryStorage, "deleteDocumentRecovery").mockResolvedValue()
    let finish!: () => void
    const pending = new Promise<void>(resolve => { finish = resolve })
    const write = vi.fn(() => pending)
    vi.stubGlobal("showSaveFilePicker", vi.fn().mockResolvedValue({
      name: "lesson.html", createWritable: async() => ({write, close: async() => {}}),
    }))
    host.backendClient = {updateDocument: vi.fn(async() => { await write(); return {id: "saved", title: "lesson", format: "html"} })}
    mockSaveSnapshot(editor, "<p>Saved snapshot</p>")
    const reload = vi.spyOn(host, "reloadDocument").mockResolvedValue(undefined)
    const saving = host.saveDocument()
    await vi.waitFor(() => expect(write).toHaveBeenCalledOnce())
    const container = target === "template" ? template.content : iframe.contentDocument!.body
    container.append(iframe.contentDocument!.createElement("p"))
    await new Promise(resolve => setTimeout(resolve, 0))
    await host.newDocument()
    await host.saveDocument()
    expect(reload).not.toHaveBeenCalled()
    expect(write).toHaveBeenCalledOnce()
    finish()
    await saving
    expect(host.fileDirty).toBe(true)
    expect(host.documentRecoveryCheckpoint).toBe(draft)
    expect(remove).not.toHaveBeenCalled()
  })

  it("preserves edits made while an opened file is being read", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    let finish!: (source: string) => void
    const text = vi.fn(() => new Promise<string>(resolve => { finish = resolve }))
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([{getFile: async() => ({name: "opened.html", text})}]))
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true))
    const reload = vi.spyOn(host, "reloadDocument").mockResolvedValue(undefined)
    const error = vi.spyOn(host, "reportFileError").mockImplementation(() => {})
    const opening = host.openDocument()
    await vi.waitFor(() => expect(text).toHaveBeenCalledOnce())
    iframe.contentDocument!.body.append(iframe.contentDocument!.createElement("p"))
    await new Promise(resolve => setTimeout(resolve, 0))
    finish("<p>Opened</p>")
    await opening
    expect(reload).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledWith(expect.objectContaining({message: expect.stringContaining("changed while opening")}))
  })


  it("settles cancellation and timeouts while iframe initialization is stalled", async () => {
    const {editor} = await mountEditor()
    let ready!: (value: Window) => void
    vi.spyOn(editor as unknown as {waitForEditorWindow(): Promise<Window>}, "waitForEditorWindow")
      .mockReturnValue(new Promise(resolve => { ready = resolve }))
    const controller = new AbortController()
    const aborted = editor.execute({type: "undo"}, {signal: controller.signal})
    controller.abort()
    await expect(aborted).rejects.toMatchObject({name: "AbortError"})
    vi.useFakeTimers()
    try {
      const timedOut = editor.execute({type: "undo"})
      const assertion = expect(timedOut).rejects.toThrow("did not respond in time")
      await vi.advanceTimersByTimeAsync(15_001)
      await assertion
    }
    finally { vi.useRealTimers() }
    const post = vi.spyOn(editor as unknown as {postToEditor(value: unknown): void}, "postToEditor")
    ready(window)
    await Promise.resolve()
    expect(post).not.toHaveBeenCalled()
  })

  it("starts new documents with the current WebWriter generator metadata", async () => {
    const {iframe} = await mountEditor()

    expect(iframe.contentDocument!.head.querySelector('meta[name="generator"]')?.getAttribute("content"))
      .toBe(WEBWRITER_GENERATOR)
  })

  it("discards the entire iframe and ignores old document messages when creating a new document", async () => {
    const {editor, iframe, editorWindow} = await mountEditor()
    const host = editor as any
    const oldDocument = iframe.contentDocument!
    oldDocument.documentElement.setAttribute("data-authored", "old")
    oldDocument.head.insertAdjacentHTML("beforeend", "<title>Old canvas</title><style>body {color: red}</style>")
    oldDocument.body.className = "ww-canvas"
    oldDocument.body.innerHTML = '<div><div><custom-widget answer="42"><!--keep--><p>Old canvas content</p></custom-widget></div></div>'
    oldDocument.body.attachShadow({mode: "open"}).innerHTML = "<slot></slot><div>Old controls</div>"
    const oldHTML = oldDocument.documentElement.outerHTML
    await new Promise(resolve => setTimeout(resolve, 0))
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true))
    host.frameState = {update: [1, 2, 3]}
    host.savedEditorSelection = {anchor: {}, focus: {}}
    host.undoState = {canUndo: true, canRedo: true}
    const initializeFrame = host.initializeEditorFrame.bind(host)
    vi.spyOn(host as {initializeEditorFrame(frame: HTMLIFrameElement): void}, "initializeEditorFrame").mockImplementation(frame => {
      if(frame === host.editorIframe()) wirePackageLoadCompletion(frame.contentWindow!)
      initializeFrame(frame)
    })

    for(let iteration = 0; iteration < 2; iteration++) {
      const previousFrame = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.editor-frame")!
      await host.newDocument("document")
      await editor.updateComplete
      const freshFrame = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.editor-frame")!
      expect(freshFrame).not.toBe(previousFrame)
      expect(previousFrame.isConnected).toBe(false)
      expect(freshFrame.contentWindow).not.toBe(editorWindow)
      expect(host.editorDocument).toBe(freshFrame.contentDocument)
      expect(host.editorDocument.documentElement.hasAttribute("data-authored")).toBe(false)
      expect(host.editorDocument.title).toBe("")
      expect(host.editorDocument.body.innerHTML).toBe("")
      expect(host.editorDocument.body.shadowRoot).toBeNull()
      expect(host.frameState).toBeUndefined()
      expect(host.savedEditorSelection).toBeNull()
      expect(host.undoState).toEqual({canUndo: false, canRedo: false})
      expect(host.documentLayout).toMatchObject({mode: "document", canConvert: true})
      expect(host.documentLayoutsDismissed).toBe(false)
      expect(host.fileDirty).toBe(false)

      initializeFrame(previousFrame)
      host.editorOpaque = true
      window.dispatchEvent(new MessageEvent("message", {
        origin: window.location.origin, source: editorWindow,
        data: {...frameUpdate(host, oldHTML), bridgeNonce: host.bridgeNonce},
      }))
      host.handleEditorMessage(new MessageEvent("message", {
        origin: new URL(host.frameShellURL("editor", host.frameRevision)).origin, source: editorWindow,
        data: {type: "webwriter-editor-frame-ready", bridgeNonce: host.bridgeNonce},
      }))
      expect(host.editorDocument).toBe(freshFrame.contentDocument)
      expect(host.editorWindow).toBe(freshFrame.contentWindow)
      expect(host.fileDirty).toBe(false)
      host.editorOpaque = false

      editor.requestUpdate()
      await editor.updateComplete
      expect(editor.shadowRoot!.querySelector("iframe.editor-frame")).toBe(freshFrame)
    }
  })

  it("passes the saved-once accessibility gate into initial and restarted editor frames", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const checkInitialization = async (enabled: boolean) => {
      host.accessibilityReviewEnabled = enabled
      const post = vi.spyOn(host, "postToEditor")
      host.initializeEditorFrame(iframe)
      await vi.waitFor(() => expect(post).toHaveBeenCalledWith(expect.objectContaining({
        type: initializeEditorMessage, accessibilityReviewEnabled: enabled,
      })))
      await host.packageLoadPromise
      post.mockRestore()
    }
    await checkInitialization(false)
    await checkInitialization(true)
  })

  it("includes the preferred language in fresh document HTML before initialization", async () => {
    const {editor, iframe} = await mountEditor(editor => {
      Object.assign(editor, {settings: {...defaultAppSettings(), language: "de"}})
    })
    const host = editor as any
    const source = new DOMParser().parseFromString(host.editorSrcdocFromHTML(null), "text/html")
    expect(source.documentElement.lang).toBe("de")
    expect(source.head.querySelector('meta[name="generator"]')?.getAttribute("content")).toBe(WEBWRITER_GENERATOR)
    expect(source.body.childNodes).toHaveLength(0)
    expect(iframe.contentDocument!.documentElement.lang).toBe("de")

    const loaded = new DOMParser().parseFromString(host.editorSrcdocFromHTML('<html lang="fr"><head></head><body><p>Bonjour</p></body></html>'), "text/html")
    expect(loaded.documentElement.lang).toBe("fr")
    expect(loaded.body.textContent).toBe("Bonjour")
  })

  it.each([undefined, "en", "fr"])("uses browser detection or the saved %s override for initial and new documents", async language => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["de-DE", "en-US"])
    if(language) localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({language, shortcutsVersion: 2}))
    const {editor, iframe} = await mountEditor()
    const expected = language ?? "de-DE"
    expect(iframe.contentDocument!.documentElement.lang).toBe(expected)
    expect((editor as any).settings.language).toBe(expected)

    const reload = vi.spyOn(editor as any, "reloadDocument").mockResolvedValue(undefined)
    await (editor as any).newDocument()
    expect(reload).toHaveBeenCalledWith(expect.stringContaining(`<html lang="${expected}">`), true, null, undefined, {discardRecovery: false})
  })

  it("preserves authored meta refresh metadata in the editor frame HTML", async () => {
    const {editor} = await mountEditor()
    const source = new DOMParser().parseFromString((editor as any).editorSrcdocFromHTML(
      '<!doctype html><html><head><meta http-equiv="refresh" content="5; URL=/next" data-authored="yes"></head><body>Keep editing</body></html>',
    ), "text/html")
    const refresh = source.head.querySelector('meta[http-equiv="refresh"]')

    expect(refresh?.getAttribute("http-equiv")).toBe("refresh")
    expect(refresh?.getAttribute("content")).toBe("5; URL=/next")
    expect(refresh?.getAttribute("data-authored")).toBe("yes")
    expect(source.body.textContent).toBe("Keep editing")
  })

  it("shows a startup error from the current editor frame and rejects readiness", async () => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const frameOrigin = host.frameShellURL("editor", host.frameRevision).split("/frame-shell.html")[0]
    host.editorWindow = null
    const waitingForEditor = host.waitForEditorWindow()

    host.handleEditorMessage(new MessageEvent("message", {
      origin: frameOrigin,
      source: iframe.contentWindow,
      data: {type: "webwriter-frame-error", kind: "editor", revision: String(host.frameRevision),
        bridgeNonce: host.bridgeNonce, message: "Unsupported refresh"},
    }))

    expect(host.fileError).toBe("Unsupported refresh")
    expect(host.documentLoading).toBe(false)
    await expect(waitingForEditor).rejects.toThrow("Unsupported refresh")
    await expect(host.waitForEditorWindow()).rejects.toThrow("Unsupported refresh")
  })

  it.each(["canvas", "slides"] as const)("uses the selected %s layout for File → New and keeps its fresh state clean", async mode => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!.dispatchEvent(new CustomEvent("app-settings-change", {
      detail: {...defaultAppSettings(), defaultLayout: mode}, bubbles: true, composed: true,
    }))
    const reload = vi.spyOn(host, "reloadDocument").mockImplementation(async () => {
      iframe.contentDocument!.body.innerHTML = "<p></p>"
    })
    const execute = vi.spyOn(editor, "execute").mockImplementation(async action => {
      if(action.type === "setDocumentLayout") iframe.contentDocument!.body.className = mode === "canvas" ? "ww-canvas" : "ww-slides"
      return true
    })

    await host.newDocument()

    expect(reload).toHaveBeenCalledWith(expect.stringContaining('<meta name="generator"'), true, null, undefined, {discardRecovery: false})
    expect(execute).toHaveBeenCalledWith({type: "setDocumentLayout", mode, expectedMode: "document"})
    expect(host.fileDirty).toBe(false)
    expect(host.isFreshDocumentUnchanged()).toBe(true)
    iframe.contentDocument!.querySelector("p")!.textContent = "Edited"
    expect(host.isFreshDocumentUnchanged()).toBe(false)
  })

  it.each([
    ["canvas", false], ["canvas", true], ["slides", false], ["slides", true],
  ] as const)("keeps edits made while creating a new %s document dirty (isolated frame: %s)", async (mode, isolated) => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    await vi.waitFor(() => expect(host.dirtyTrackingReady).toBe(true))
    const doc = iframe.contentDocument!
    vi.spyOn(host, "reloadDocument").mockImplementation(async () => {
      doc.body.innerHTML = "<p></p>"
    })
    let complete!: (result: boolean) => void
    const execute = vi.spyOn(editor, "execute").mockImplementation(() => new Promise(resolve => {complete = resolve}))
    if(isolated) {
      host.editorOpaque = true
      vi.spyOn(host, "requestFrameControl").mockImplementation(async () => {
        window.dispatchEvent(new MessageEvent("message", {source: iframe.contentWindow, data: frameUpdate(host, doc)}))
        return {html: doc.documentElement.outerHTML}
      })
    }
    const creating = host.newDocument(mode)
    await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({type: "setDocumentLayout", mode, expectedMode: "document"}))
    doc.body.className = mode === "canvas" ? "ww-canvas" : "ww-slides"
    doc.body.innerHTML = "<p>Typed while creating the document</p>"
    await new Promise(resolve => setTimeout(resolve, 0))
    complete(true)
    await creating
    expect(host.fileDirty).toBe(true)
    expect(host.isFreshDocumentUnchanged()).toBe(false)
    const unload = new Event("beforeunload", {cancelable: true})
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(true)
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(false))
    expect(host.confirmDocumentSwitch()).toBeNull()
  })

  it.each(["document", "canvas", "slides", "board"] as const)("creates an explicit %s layout from the New submenu without changing the default", async mode => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.settings = {...host.settings, defaultLayout: "slides"}
    const reload = vi.spyOn(host, "reloadDocument").mockResolvedValue(undefined)
    const apply = vi.spyOn(host, "applyDefaultLayout").mockResolvedValue(undefined)
    editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label: `new:${mode}`}, bubbles: true, composed: true,
    }))
    await vi.waitFor(() => expect(apply).toHaveBeenCalledWith(mode, host.frameRevision))
    expect(reload).toHaveBeenCalledOnce()
    expect(host.settings.defaultLayout).toBe("slides")
    expect(host.fileDirty).toBe(false)
  })

  it("applies the saved default layout to the first blank document", async () => {
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({...defaultAppSettings(), defaultLayout: "canvas"}))
    const execute = vi.spyOn(DomEditor.prototype, "execute").mockImplementation(async function(this: DomEditor, action) {
      if(action.type === "setDocumentLayout") this.shadowRoot!.querySelector("iframe")!.contentDocument!.body.classList.add("ww-canvas")
      return true
    })
    const {editor} = await mountEditor()
    await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({type: "setDocumentLayout", mode: "canvas", expectedMode: "document"}))
    expect((editor as any).fileDirty).toBe(false)
  })

  it("keeps the Style toolbox hidden after settings changes without changing authored HTML", async () => {
    const {editor, iframe} = await mountEditor()
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const authoredHTML = iframe.contentDocument!.documentElement.outerHTML
    await toolbox.updateComplete
    expect(toolbox.showStyleToolbox).toBe(false)
    for(const disableAnimations of [true, false]) {
      ribbon.dispatchEvent(new CustomEvent("app-settings-change", {
        detail: {...defaultAppSettings(), disableAnimations}, bubbles: true, composed: true,
      }))
      await editor.updateComplete
      await toolbox.updateComplete
      expect(toolbox.shadowRoot!.querySelector('button[data-tool="Style"]')).toBeNull()
      expect(iframe.contentDocument!.documentElement.outerHTML).toBe(authoredHTML)
    }
  })

  it("applies and reverses motion preferences without changing authored HTML", async () => {
    const {editor, iframe} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    await ribbon.updateComplete
    const document = iframe.contentDocument!
    const authoredHTML = document.documentElement.outerHTML
    const originalSheets = [...document.adoptedStyleSheets]
    const changeMotion = async (disableAnimations: boolean) => {
      ribbon.dispatchEvent(new CustomEvent("app-settings-change", {
        detail: {...defaultAppSettings(), disableAnimations}, bubbles: true, composed: true,
      }))
      await editor.updateComplete
      await ribbon.updateComplete
    }

    expect(editor.hasAttribute("disable-animations")).toBe(false)
    await changeMotion(true)
    expect(editor.hasAttribute("disable-animations")).toBe(true)
    expect(ribbon.settings.disableAnimations).toBe(true)
    expect(document.adoptedStyleSheets).toHaveLength(originalSheets.length + 1)
    expect(document.adoptedStyleSheets.at(-1)!.cssRules[0].cssText).toContain("--ww-ui-animation: none")
    expect(document.documentElement.outerHTML).toBe(authoredHTML)

    // A repeated frame load must reapply the preference without accumulating sheets.
    iframe.dispatchEvent(new Event("load"))
    expect(document.adoptedStyleSheets).toHaveLength(originalSheets.length + 1)
    await changeMotion(false)
    expect(editor.hasAttribute("disable-animations")).toBe(false)
    expect(document.adoptedStyleSheets).toEqual(originalSheets)
    expect(document.documentElement.outerHTML).toBe(authoredHTML)

    await changeMotion(true)
    editor.remove()
    expect(document.adoptedStyleSheets).toEqual(originalSheets)
  })

  it("restores the saved motion preference before rendering the editing UI", async () => {
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({...defaultAppSettings(), disableAnimations: true}))
    const {editor, iframe} = await mountEditor()
    expect(editor.hasAttribute("disable-animations")).toBe(true)
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    await ribbon.updateComplete
    expect(ribbon.settings.disableAnimations).toBe(true)
    expect(iframe.contentDocument!.adoptedStyleSheets.at(-1)!.cssRules[0].cssText).toContain("--ww-ui-animation: none")
  })

  it("runs configured shortcuts in the editor frame and suppresses replaced defaults", async () => {
    const {editor, iframe} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const defaults = defaultAppSettings()
    const settings = {
      ...defaults,
      shortcuts: {...defaults.shortcuts, "editor.undo": "Alt+U"},
    }
    editor.shadowRoot!.querySelector("app-ribbon")!.dispatchEvent(new CustomEvent("app-settings-change", {
      detail: settings,
      bubbles: true,
      composed: true,
    }))

    const configured = new KeyboardEvent("keydown", {
      key: "u", code: "KeyU", altKey: true, bubbles: true, cancelable: true,
    })
    iframe.contentDocument!.dispatchEvent(configured)
    expect(configured.defaultPrevented).toBe(true)
    expect(execute).toHaveBeenCalledWith({type: "undo"})

    execute.mockClear()
    const old = defaults.shortcuts["editor.undo"]
    const replaced = new KeyboardEvent("keydown", {
      key: "z",
      code: "KeyZ",
      metaKey: old.includes("Meta"),
      ctrlKey: old.includes("Ctrl"),
      bubbles: true,
      cancelable: true,
    })
    iframe.contentDocument!.dispatchEvent(replaced)
    expect(replaced.defaultPrevented).toBe(true)
    expect(execute).not.toHaveBeenCalled()
  })

  it.each([
    ["G", "font-family", "font-combobox", "Font family", "text.fontFamily"],
    ["H", "font-size", "font-size-combobox", "Font size", "text.fontSize"],
  ] as const)("routes the %s font picker shortcut from the editor", async (key, name, tag, label, id) => {
    const {editor, iframe, editorWindow} = await mountEditor()
    dispatchMarkState(editor, editorWindow, {canMark: true, marks: [], styles: {"font-size": "16px"}})
    await editor.updateComplete
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    await ribbon.updateComplete
    const open = vi.spyOn(ribbon, "openFontPicker").mockResolvedValue(undefined)
    const event = new KeyboardEvent("keydown", {key, code: `Key${key}`, altKey: true, shiftKey: true, cancelable: true})
    iframe.contentDocument!.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(open).toHaveBeenCalledExactlyOnceWith(name)
    const picker = ribbon.shadowRoot!.querySelector<RibbonCombobox>(`ribbon-combobox[name="${name}"]`)!
    await picker.updateComplete
    const field = picker.shadowRoot!.querySelector(tag)!
    await field.updateComplete
    expect(field.shadowRoot!.querySelector("input")!.title).toBe(`${label} (${formatShortcut(ribbon.settings.shortcuts[id])})`)
  })

  it("runs formatting shortcuts and lists them in native ribbon tooltips", async () => {
    const {editor, iframe, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    dispatchMarkState(editor, editorWindow, {canMark: true, marks: []})
    await editor.updateComplete
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    await ribbon.updateComplete
    for(const [id, action, label, key, code] of [
      ["text.clear", "removeMarks", "Remove formatting", "Backspace", "Backspace"],
      ["text.increase", "increaseFontSize", "Increase font size", ">", "Period"],
      ["text.decrease", "decreaseFontSize", "Decrease font size", "<", "Comma"],
    ]) {
      const shortcut = ribbon.settings.shortcuts[id]
      const event = new KeyboardEvent("keydown", {key, code, shiftKey: true, altKey: shortcut.includes("Alt"),
        ctrlKey: shortcut.includes("Ctrl"), metaKey: shortcut.includes("Meta"), cancelable: true})
      iframe.contentDocument!.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect(execute).toHaveBeenLastCalledWith({type: action})
      const button = ribbon.shadowRoot!.querySelector<RibbonButton>(`ribbon-button[action="${action}"]`)!
      expect(button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.title).toBe(`${label} (${formatShortcut(shortcut)})`)
    }
  })

  it("focuses the AI bar and opens numbered toolboxes with the configured shortcuts", async () => {
    const {editor, iframe} = await mountEditor(editor => Object.assign(editor, {backendState: "connected"}))
    const focus = vi.spyOn(HTMLElement.prototype, "focus")
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    const press = (key: string, code: string, shiftKey = true) => {
      const event = new KeyboardEvent("keydown", {key, code, altKey: true, shiftKey, cancelable: true})
      iframe.contentDocument!.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }
    await ribbon.updateComplete
    press("J", "KeyJ")
    const prompt = ribbon.shadowRoot!.querySelector<HTMLTextAreaElement>(".ai-prompt-input")!
    await vi.waitFor(() => expect(focus.mock.contexts).toContain(prompt))
    expect(prompt.title).toBe(`AI prompt (${formatShortcut(ribbon.settings.shortcuts["editor.focusAI"])})`)

    toolbox.showStyleToolbox = true
    await toolbox.updateComplete
    const oldStyleShortcut = new KeyboardEvent("keydown", {key: "2", code: "Digit2", altKey: true, shiftKey: true, cancelable: true})
    iframe.contentDocument!.dispatchEvent(oldStyleShortcut)
    expect(oldStyleShortcut.defaultPrevented).toBe(false)
    expect(toolbox.shadowRoot!.querySelector<HTMLButtonElement>('[data-tool="Style"]')!.title).toBe("Style")
    const oldDistributeShortcut = new KeyboardEvent("keydown", {key: "5", code: "Digit5", altKey: true, shiftKey: true, cancelable: true})
    iframe.contentDocument!.dispatchEvent(oldDistributeShortcut)
    expect(oldDistributeShortcut.defaultPrevented).toBe(false)
    for(const [key, tool] of [["1", "Edit"], ["3", "AI"], ["4", "Review"]]) {
      press(key, `Digit${key}`)
      expect(toolbox.activeTool).toBe(tool)
      await toolbox.updateComplete
      const button = toolbox.shadowRoot!.querySelector<HTMLButtonElement>(`[data-tool="${tool}"]`)!
      expect(button.title).toContain(formatShortcut(ribbon.settings.shortcuts[`toolbox.${tool.toLowerCase()}`]))
    }

    const settings: AppSettings = {...ribbon.settings, shortcuts: {...ribbon.settings.shortcuts, "toolbox.review": "Alt+9"}}
    ribbon.dispatchEvent(new CustomEvent("app-settings-change", {detail: settings, bubbles: true, composed: true}))
    await editor.updateComplete
    press("9", "Digit9", false)
    await toolbox.updateComplete
    expect(toolbox.activeTool).toBe("Review")
    expect(toolbox.shadowRoot!.querySelector<HTMLButtonElement>('[data-tool="Review"]')!.title).toBe(`Review (${formatShortcut("Alt+9")})`)

    Object.assign(editor, {previewActive: true})
    await editor.updateComplete
    await toolbox.updateComplete
    press("0", "Digit0")
    await toolbox.updateComplete
    expect(toolbox.activeTool).toBe("Feedback")
    expect(toolbox.shadowRoot!.querySelector<HTMLButtonElement>('[data-tool="Feedback"]')!.title)
      .toBe(`Feedback (${formatShortcut(settings.shortcuts["toolbox.feedback"])})`)
  })

  it.each(["Ctrl", "Meta"])("preserves native undo in UI fields and widget controls (%s)", async modifier => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    host.settings = {...host.settings, shortcuts: {...host.settings.shortcuts, "editor.undo": `${modifier}+Z`}}
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    await ribbon.updateComplete
    dispatchMarkState(editor, iframe.contentWindow!, {canMark: true, marks: ["a"], attributes: {a: {href: "#intro"}}, link: {
      active: true, identity: "shortcut-link", href: "#intro", attributes: {href: "#intro"}, text: "Intro", targets: [],
    }})
    await editor.updateComplete
    const keyboard = editor.shadowRoot!.querySelector<LinkKeyboard>("dom-editor-link-keyboard")!
    await keyboard.updateComplete
    const fields = [ribbon.shadowRoot!.querySelector(".ai-prompt-input")!, keyboard.shadowRoot!.querySelector("#link-search")!]
    const frameDocument = iframe.contentDocument!
    frameDocument.body.setAttribute("contenteditable", "")
    const widget = frameDocument.createElement("test-widget")
    frameDocument.body.append(widget)
    const root = widget.attachShadow({mode: "open"})
    const input = frameDocument.createElement("input")
    root.append(input)
    fields.push(input)
    const nativeHandler = vi.fn()
    for(const field of fields) {
      expect(field).not.toBeNull()
      field.addEventListener("keydown", nativeHandler)
      const event = new KeyboardEvent("keydown", {key: "z", code: "KeyZ", ctrlKey: modifier === "Ctrl", metaKey: modifier === "Meta",
        bubbles: true, composed: true, cancelable: true})
      field.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
    }
    expect(nativeHandler).toHaveBeenCalledTimes(fields.length)
    expect(execute).not.toHaveBeenCalled()

    const event = new KeyboardEvent("keydown", {key: "z", code: "KeyZ", ctrlKey: modifier === "Ctrl", metaKey: modifier === "Meta",
      bubbles: true, cancelable: true})
    frameDocument.querySelector("p")!.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(execute).toHaveBeenCalledWith({type: "undo"})
    execute.mockClear()
    const shellEvent = new KeyboardEvent("keydown", {key: "z", code: "KeyZ", ctrlKey: modifier === "Ctrl", metaKey: modifier === "Meta",
      bubbles: true, composed: true, cancelable: true})
    ribbon.dispatchEvent(shellEvent)
    expect(shellEvent.defaultPrevented).toBe(true)
    expect(execute).toHaveBeenCalledWith({type: "undo"})
  })

  it("dispatches insertion shortcuts after loading legacy saved settings", async () => {
    const settings = defaultAppSettings()
    for(const id of Object.keys(settings.shortcuts)) {
      if(id.startsWith("insert.")) settings.shortcuts[id] = ""
    }
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify(settings))
    const {editor, iframe} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const shortcut = defaultAppSettings().shortcuts["insert.image"]
    const event = new KeyboardEvent("keydown", {
      key: "7", code: "Digit7", metaKey: shortcut.includes("Meta"), ctrlKey: shortcut.includes("Ctrl"),
      bubbles: true, cancelable: true,
    })
    iframe.contentDocument!.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(execute).toHaveBeenCalledExactlyOnceWith({type: "insertElement", tag: "picture"})
  })

  it.each([true, false])("dispatches all numbered insertion shortcuts (Apple: %s)", async apple => {
    const {editor, iframe} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    editor.shadowRoot!.querySelector("app-ribbon")!.dispatchEvent(new CustomEvent("app-settings-change", {
      detail: defaultAppSettings(apple), bubbles: true, composed: true,
    }))
    const commands = [
      {type: "insertElement", tag: "ul"},
      {type: "insertElement", tag: "table"},
      {type: "insertElement", tag: "svg"},
      {type: "insertElement", tag: "iframe"},
      {type: "insertElement", tag: "h1"},
      {type: "insertElement", tag: "details"},
      {type: "insertElement", tag: "picture"},
      {type: "insertElement", tag: "audio"},
      {type: "insertElement", tag: "video"},
      {type: "insertElement", tag: "math"},
    ]
    for(const [index, command] of commands.entries()) {
      execute.mockClear()
      const formula = command.tag === "math"
      const key = formula ? "9" : String(index + 1)
      const event = new KeyboardEvent("keydown", {
        key, code: `Digit${key}`,
        metaKey: !formula && apple,
        ctrlKey: !formula && !apple,
        altKey: formula, shiftKey: formula,
        bubbles: true, cancelable: true,
      })
      iframe.contentDocument!.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect(execute).toHaveBeenCalledExactlyOnceWith(command)
      await Promise.resolve()
    }
  })

  it("applies document language while retaining the English interface language", async () => {
    const {editor} = await mountEditor()
    const originalLanguage = language()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(true)
    const settings = {...defaultAppSettings(), language: "de"}
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    ribbon.dispatchEvent(new CustomEvent("app-settings-change", {
      detail: settings,
      bubbles: true,
      composed: true,
    }))

    expect(editor.lang).toBe(originalLanguage)
    await editor.updateComplete
    expect(ribbon.interfaceLanguage).toBe(originalLanguage)
    expect(execute).toHaveBeenCalledWith({type: "setDocumentHeadField", field: "language", value: "de"})

    execute.mockClear()
    try {
      setLanguage("fr", false)
      await editor.updateComplete
      expect(editor.lang).toBe("fr")
      expect(ribbon.interfaceLanguage).toBe("fr")
      expect(execute).not.toHaveBeenCalledWith(expect.objectContaining({type: "setDocumentHeadField"}))
    }
    finally { setLanguage(originalLanguage, false) }
  })

  it("routes bridged document-head state and form actions", async () => {
    const {editor, editorWindow} = await mountEditor()
    const nextState = {
      ...emptyDocumentHeadState(),
      title: "Head title",
      generator: WEBWRITER_GENERATOR,
    }
    window.dispatchEvent(new MessageEvent("message", {
      source: editorWindow,
      data: {type: documentHeadStateChangeEvent, detail: nextState},
    }))
    await editor.updateComplete
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    expect(toolbox.documentHead.title).toBe("Head title")

    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    toolbox.dispatchEvent(new CustomEvent("document-head-action", {
      detail: {type: "setDocumentHeadField", field: "title", value: "Changed"},
      bubbles: true,
      composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({type: "setDocumentHeadField", field: "title", value: "Changed"})
    await vi.waitFor(() => expect((editor as any).fileDirty).toBe(true))
  })

  it.each(["empty", "local"])("automatically logs in when the no-auth backend answers without changing the %s document's storage", async documentKind => {
    const sessionResponse = new Response(JSON.stringify({
      kind: "webwriter-dev-server",
      version: 1,
      authentication: "none",
      user: {id: "local-development", name: "Local developer"},
      apiBaseUrl: "http://localhost:1234/api",
      collaborationUrl: "ws://localhost:1234",
      adminUrl: "http://localhost:1234/admin",
      capabilities: ["documents", "collaboration", "inference", "providers"],
    }), {headers: {"Content-Type": "application/json"}})
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(sessionResponse)
      .mockResolvedValue(new Response(JSON.stringify({providers: [], activeProviderId: null}), {
        headers: {"Content-Type": "application/json"},
      })))
    const {editor} = await mountEditor()
    const host = editor as any
    const login = host.loginToBackend()
    if(documentKind === "local") host.fileHandle = {name: "Linked.html"}
    await login

    await vi.waitFor(() => expect((editor as any).backendState).toBe("connected"))
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    await ribbon.updateComplete

    expect(host.storageLocation).toBe(documentKind === "local" ? "local" : "development-server")
    expect(ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".login-button")?.textContent).toContain("Local dev")
    expect(getComputedStyle(ribbon.shadowRoot!.querySelector(".login-button")!).display).toBe("none")
  })

  it("keeps the AI toolbox open when the editor receives a pointer", async () => {
    const {editor, iframe} = await mountEditor(editor => Object.assign(editor, {backendState: "connected"}))
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const expand = ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".ai-chat-brand-button")!

    expand.click()
    await ribbon.updateComplete
    expect(ribbon.aiChatOpen).toBe(true)

    iframe.contentDocument!.dispatchEvent(new PointerEvent("pointerdown", {button: 0, bubbles: true}))
    await ribbon.updateComplete

    expect(ribbon.aiChatOpen).toBe(true)
  })

  it("routes in-document AI review buttons to the ribbon", async () => {
    const {editor, iframe} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const review = vi.spyOn(ribbon, "reviewPendingAIEdit")

    const handled = iframe.contentWindow!.dispatchEvent(new CustomEvent(aiEditReviewEvent, {
      detail: {action: "accept", editId: "edit-inline"},
      bubbles: true,
      composed: true,
      cancelable: true,
    }))

    expect(handled).toBe(false)
    expect(review).toHaveBeenCalledWith("accept", "edit-inline")
  })

  it("restores installed packages and starts the package catalog fetch on mount", async () => {
    localStorage.setItem(INSTALLED_PACKAGES_STORAGE_KEY, JSON.stringify([demoPackage]))
    vi.spyOn(packageDependencies, "resolvePackageDependencies").mockResolvedValue({entries: demoPackage.scripts, map: {}})
    const search = vi.mocked(WebWriterPackageRegistry.prototype.search)
    const editor = new DomEditor()
    Object.assign(editor, {frameStarted: true})
    document.body.append(editor)
    await editor.updateComplete
    const iframe = editor.shadowRoot!.querySelector("iframe")!
    const postMessage = wirePackageLoadCompletion(iframe.contentWindow!)
    iframe.dispatchEvent(new Event("load"))

    expect(search).toHaveBeenCalledTimes(1)
    expect((editor as unknown as {installedPackages: WebWriterPackage[]}).installedPackages).toEqual([demoPackage])

    // Widget scripts load after their import map is resolved.
    await (editor as any).packageLoadPromise
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: loadWidgetsMessage,
      widgets: [{name: demoPackage.name, version: demoPackage.version}],
      packages: [demoPackage],
      importMap: {},
      requestId: expect.any(String),
    }), window.location.origin)
  })

  it("refreshes restored widget labels before showing them in the package dropdown", async () => {
    const pkg = {...demoPackage, members: [demoPackage.members[1], {
      ...demoPackage.members[0],
      exportName: "./widgets/webwriter-word-puzzle.*",
      tagName: "webwriter-word-puzzle",
      label: "Webwriter Word Puzzle",
      editingConfig: {},
    }]}
    localStorage.setItem(INSTALLED_PACKAGES_STORAGE_KEY, JSON.stringify([pkg]))
    const editor = new DomEditor()
    Object.assign(editor, {frameStarted: true})
    document.body.append(editor)
    await editor.updateComplete

    const installed = (editor as unknown as {installedPackages: WebWriterPackage[]}).installedPackages[0]
    expect(installed.members[1]).toEqual({...pkg.members[1], label: "Word Puzzle"})
    expect(installed.members[0]).toEqual(pkg.members[0])
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    await ribbon.updateComplete
    const button = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Demo"]')!
    await button.updateComplete
    expect(button.submenu[0]).toMatchObject({label: "Word Puzzle"})
  })

  it("revalidates the package catalog on every request and coalesces in-flight requests", async () => {
    const editor = new DomEditor()
    const load = (event?: Event) => (editor as unknown as {loadPackageCatalog(event?: Event): Promise<void>}).loadPackageCatalog(event)
    const search = vi.mocked(WebWriterPackageRegistry.prototype.search)
    const dependencies = vi.spyOn(editor as any, "refreshPackageDependencies").mockResolvedValue(undefined)
    const request = () => new Event("package-catalog-request")
    const refresh = () => new CustomEvent("package-catalog-request", {detail: {refresh: true}})
    await load()
    search.mockResolvedValueOnce([demoPackage])
    await load(request())
    expect(search).toHaveBeenCalledTimes(2)
    expect(dependencies).toHaveBeenCalledTimes(1)
    expect((editor as any).packages).toEqual([demoPackage])

    let complete!: (packages: WebWriterPackage[]) => void
    search.mockReturnValueOnce(new Promise(resolve => { complete = resolve }))
    const pending = load(refresh())
    await load(request())
    expect(search).toHaveBeenCalledTimes(3)
    const updated = {...demoPackage, version: "2.0.0"}
    complete([updated])
    await pending
    expect((editor as any).packages).toEqual([updated])
    expect(dependencies).toHaveBeenCalledTimes(2)

    search.mockRejectedValueOnce(new Error("Catalog unavailable"))
    await load(request())
    expect((editor as any).packageError).toBe("Catalog unavailable")
    expect((editor as any).packages).toEqual([])
    expect(dependencies).toHaveBeenCalledTimes(2)
  })

  it("refreshes the catalog on request and applies only compatible published updates", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const current = {...demoPackage, version: "1.0.0"}
    const compatible = {...current, version: "1.1.0"}
    const major = {...current, version: "2.0.0"}
    const local: WebWriterPackage = {...current, name: "@webwriter/local", developerSource: {kind: "local", path: "fixtures/local"}}
    const other = {...current, name: "@webwriter/other"}
    host.installedPackages = [current, local, other]
    const search = vi.mocked(WebWriterPackageRegistry.prototype.search)
    search.mockResolvedValue([major, {...local, version: "2.0.0"}, {...other, version: "2.0.0"}])
    const compatibleVersion = vi.mocked(WebWriterPackageRegistry.prototype.latestCompatibleVersion)
    compatibleVersion.mockImplementation(async (name, version) => name === current.name ? compatible.version : version)
    vi.spyOn(host.packageRegistry, "getPackage").mockResolvedValue(compatible)
    const reload = vi.spyOn(host, "reloadEditor").mockImplementation(async next => {host.installedPackages = next})
    host.settings = {...host.settings, autoUpdatePackages: false}
    await host.loadPackageCatalog(new Event("package-catalog-request"))
    expect(host.packages[0]).toBe(major)
    expect(reload).not.toHaveBeenCalled()
    host.settings = {...host.settings, autoUpdatePackages: true}
    await host.loadPackageCatalog(new Event("package-catalog-request"))
    expect(reload).toHaveBeenCalledExactlyOnceWith([compatible, local, other])
    expect(host.packages[0]).toBe(major)
    expect(compatibleVersion).not.toHaveBeenCalledWith(local.name, expect.anything())
  })

  it("confirms a major widget upgrade before replacing the installed package", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const current = {...demoPackage, version: "1.0.0"}
    const update = {...current, version: "2.0.0"}
    host.installedPackages = [current]
    host.packages = [update]
    const getPackage = vi.spyOn(host.packageRegistry, "getPackage").mockResolvedValue(update)
    const reload = vi.spyOn(host, "reloadEditor").mockResolvedValue(undefined)
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const dialog = ribbon.shadowRoot!.querySelector<HTMLDialogElement>("#package-major-change-dialog")!

    const cancelled = host.updatePublishedPackage(current.name)
    await ribbon.updateComplete
    expect(dialog.open).toBe(true)
    expect(dialog.textContent).toContain("1.0.0 → 2.0.0")
    dialog.querySelector<HTMLButtonElement>("footer button")!.click()
    await cancelled
    expect(getPackage).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()

    const accepted = host.updatePublishedPackage(current.name)
    await ribbon.updateComplete
    expect(dialog.open).toBe(true)
    dialog.querySelector<HTMLButtonElement>("button.primary")!.click()
    await accepted
    expect(reload).toHaveBeenCalledExactlyOnceWith([update])
  })

  it("rolls back a widget update whose runtime fails to load", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const current = {...demoPackage, version: "1.0.0"}
    const update = {...current, version: "1.0.1"}
    host.installedPackages = [current]
    host.packages = [update]
    vi.spyOn(host.packageRegistry, "getPackage").mockResolvedValue(update)
    const reload = vi.spyOn(host, "reloadEditor").mockImplementationOnce(async next => {
      host.installedPackages = next
      throw new Error("Widget failed to load")
    }).mockImplementation(async next => {host.installedPackages = next})

    await host.updatePublishedPackage(current.name)

    expect(reload.mock.calls).toEqual([[[update]], [[current]]])
    expect(host.installedPackages).toEqual([current])
    expect(host.packages).toEqual([update])
    expect(host.packageError).toBe("Widget failed to load")
    expect(host.busyPackageNames).toEqual([])
  })

  it("leaves the current document open when a file's major widget change is declined", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const current = {...demoPackage, version: "1.0.0"}
    const update = {...current, version: "2.1.0"}
    host.installedPackages = [current]
    host.fileName = "Current"
    const html = `<script type="module" src="https://cdn.jsdelivr.net/npm/${current.name}@2.0.0/index.js"></script><p>Incoming</p>`
    const handle = {name: "incoming.html", getFile: async () => new File([html], "incoming.html")}
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([handle]))
    vi.mocked(WebWriterPackageRegistry.prototype.latestCompatibleVersion).mockResolvedValue(update.version)
    vi.spyOn(host.packageRegistry, "getPackage").mockResolvedValue(update)
    const confirm = vi.spyOn(host, "confirmPackageChanges").mockResolvedValue(false)
    const disconnect = vi.spyOn(host, "clearDocumentCollaboration")
    await host.openDocument()

    expect(confirm).toHaveBeenCalledWith([{name: current.name, from: "1.0.0", to: "2.1.0"}])
    expect(host.installedPackages).toEqual([current])
    expect(host.fileName).toBe("Current")
    expect(disconnect).not.toHaveBeenCalled()
  })

  it.each([
    ["missing", undefined],
    ["deprecated", "Use a supported widget instead."],
  ])("keeps the current document open and warns about a %s widget package", async (status, deprecation) => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.fileName = "Current"
    const release = `@webwriter/${status}@2.0.0`
    const html = `<script type="module" data-webwriter-original-package-entries='["https://cdn.jsdelivr.net/npm/${release}/dist/widget.js"]'></script><p>Incoming</p>`
    const handle = {name: "incoming.html", getFile: async () => new File([html], "incoming.html")}
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockResolvedValue([handle]))
    vi.mocked(WebWriterPackageRegistry.prototype.publishedPackageManifest).mockResolvedValueOnce({
      name: `@webwriter/${status}`, version: "2.0.0", deprecated: deprecation,
    })
    const getPackage = vi.spyOn(host.packageRegistry, "getPackage").mockRejectedValue(new Error("Package metadata failed (404)"))
    const disconnect = vi.spyOn(host, "clearDocumentCollaboration")
    const revision = host.frameRevision

    const opening = host.openDocument()
    const dialog = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!.shadowRoot!
      .querySelector<HTMLDialogElement>("#unsupported-widget-packages-dialog")!
    await vi.waitFor(() => expect(dialog.open).toBe(true))
    expect(dialog.textContent).toContain(release)
    if(deprecation) {
      expect(dialog.textContent).toContain(`is deprecated. ${deprecation}`)
      expect(getPackage).not.toHaveBeenCalled()
    }
    dialog.querySelector<HTMLButtonElement>("footer button")!.click()
    await opening
    expect(dialog.open).toBe(false)
    expect(host.fileError).toBe("")
    expect(host.fileName).toBe("Current")
    expect(host.frameRevision).toBe(revision)
    expect(disconnect).not.toHaveBeenCalled()
  })

  it("reloads the editor only when a catalog dependency check changes the import map", async () => {
    const pkg: WebWriterPackage = {
      ...demoPackage,
      manifest: {name: demoPackage.name, version: demoPackage.version},
    }
    const editor = new DomEditor()
    ;(editor as any).installedPackages = [pkg]
    Object.defineProperty(editor, "isConnected", {configurable: true, get: () => true})
    const reload = vi.spyOn(editor as any, "reloadEditor").mockResolvedValue(undefined)
    const resolve = vi.spyOn(packageDependencies, "resolvePackageDependencies").mockResolvedValue({
      entries: pkg.scripts, map: {imports: {lit: "https://example.test/lit-3.3.2.js"}},
    })
    const refresh = () => (editor as any).refreshPackageDependencies() as Promise<void>
    await refresh()
    expect(reload).toHaveBeenCalledTimes(1)
    await refresh()
    expect(reload).toHaveBeenCalledTimes(1)

    resolve.mockResolvedValueOnce({entries: pkg.scripts, map: {imports: {lit: "https://example.test/lit-3.3.3.js"}}})
    await refresh()
    expect(reload).toHaveBeenCalledTimes(2)
    expect((editor as any).packageImportMap.imports.lit).toBe("https://example.test/lit-3.3.3.js")

    resolve.mockRejectedValueOnce(new Error("Registry unavailable"))
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {})
    await refresh()
    expect(warning).toHaveBeenCalledOnce()
    expect(reload).toHaveBeenCalledTimes(2)
    expect((editor as any).packageImportMap.imports.lit).toBe("https://example.test/lit-3.3.3.js")

    const next = {entries: pkg.scripts, map: {imports: {lit: "https://example.test/lit-3.3.4.js"}}}
    let complete!: (plan: typeof next) => void
    resolve.mockResolvedValue(next).mockImplementationOnce(() => new Promise(done => { complete = done }))
    const priorChecks = resolve.mock.calls.length
    const first = refresh()
    const second = refresh()
    await vi.waitFor(() => expect(resolve).toHaveBeenCalledTimes(priorChecks + 1))
    complete(next)
    await Promise.all([first, second])
    expect(resolve).toHaveBeenCalledTimes(priorChecks + 2)
    expect(reload).toHaveBeenCalledTimes(3)
  })

  it("sandboxes the editor iframe while allowing fullscreen and preserving its trusted same-origin bridge", async () => {
    const {editor, iframe} = await mountEditor()
    const srcdoc = (editor as unknown as {readonly editorSrcdoc: string}).editorSrcdoc

    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts allow-same-origin allow-modals allow-popups allow-popups-to-escape-sandbox")
    expect(iframe.hasAttribute("allowfullscreen")).toBe(true)
    expect(iframe.getAttribute("allow")).toBe("camera; microphone; display-capture")
    expect(srcdoc).toMatch(/script-src 'nonce-[^']+' 'strict-dynamic'/)
    expect(srcdoc).toMatch(/style-src 'none'/)
    expect(srcdoc).toMatch(/style-src-elem 'nonce-[^']+'/)
    expect(srcdoc).toContain("style-src-attr 'unsafe-inline'")
    expect(srcdoc).toContain("connect-src * data: blob:")
    expect(srcdoc).toContain("frame-src https:")
    expect(srcdoc).toContain("worker-src blob: https:")
    expect(srcdoc).not.toContain("'unsafe-eval'")
    expect(srcdoc).toContain("'wasm-unsafe-eval'")
    expect(srcdoc).toContain('data-ww-theme="base"')
    expect(srcdoc).toContain("Pico CSS ✨ v2.1.1")
  })

  it("adds the default theme to opened documents that do not specify one", () => {
    const editor = new DomEditor()
    ;(editor as any).frameDocumentHTML = "<!doctype html><html><head><title>Lesson</title></head><body></body></html>"

    const srcdoc = (editor as any).editorSrcdoc as string

    expect(srcdoc).toContain('<style data-ww-theme="base" blocking="render">')
    expect(srcdoc.match(/data-ww-theme="base"/g)).toHaveLength(1)
  })

  it("permits installed widget compilers while keeping authored scripts nonce-gated", () => {
    const editor = new DomEditor() as unknown as {installedPackages: WebWriterPackage[], readonly editorSrcdoc: string}
    editor.installedPackages = [demoPackage]
    expect(editor.editorSrcdoc).toMatch(/script-src 'nonce-[^']+' 'strict-dynamic' 'unsafe-eval' 'wasm-unsafe-eval' 'sha256-[^']+';/)
    expect(editor.editorSrcdoc).toContain("style-src-elem * data: blob: 'unsafe-inline'")
    editor.installedPackages = [{...demoPackage, scripts: []}]
    expect(editor.editorSrcdoc).not.toContain("'unsafe-eval'")
  })

  it("preserves an explicitly selected document theme", () => {
    const editor = new DomEditor()
    ;(editor as any).frameDocumentHTML = "<!doctype html><html><head><style data-ww-theme='water'>custom source</style></head><body></body></html>"

    const srcdoc = (editor as any).editorSrcdoc as string

    expect(srcdoc).toContain('data-ww-theme="water"')
    expect(srcdoc).not.toContain('data-ww-theme="base"')
  })

  it("passes the sync URL to the editor through the bridge", async () => {
    const originalUrl = location.href
    history.replaceState({}, "", "/?session=collab-demo&source=local")

    try {
      const editor = new DomEditor()
      Object.assign(editor, {frameStarted: true})
      document.body.append(editor)
      await editor.updateComplete
      const iframe = editor.shadowRoot!.querySelector("iframe")!
      const postMessage = wirePackageLoadCompletion(iframe.contentWindow!)

      iframe.dispatchEvent(new Event("load"))

      expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
        type: initializeEditorMessage,
        syncUrl: "ws://localhost:1234/?session=collab-demo&source=local",
        bridgeNonce: expect.any(String),
      }), window.location.origin)
      expect(iframe.getAttribute("srcdoc")).not.toContain("SYNC_URL")
    }
    finally {
      history.replaceState({}, "", originalUrl)
    }
  })

  it("loads the inline scoped registry adapter before widgets", async () => {
    const editor = new DomEditor()
    ;(editor as unknown as {installedPackages: WebWriterPackage[]}).installedPackages = [demoPackage]
    Object.assign(editor, {frameStarted: true})
    document.body.append(editor)
    await editor.updateComplete
    const iframe = editor.shadowRoot!.querySelector("iframe")!
    const postMessage = wirePackageLoadCompletion(iframe.contentWindow!)
    const srcdoc = (editor as unknown as {readonly editorSrcdoc: string}).editorSrcdoc

    iframe.dispatchEvent(new Event("load"))

    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: loadWidgetsMessage,
      widgets: [{name: "@webwriter/demo", version: "1.0.0"}],
      packages: [demoPackage],
      requestId: expect.any(String),
    }), window.location.origin))
    const registryAdapter = new DOMParser().parseFromString(srcdoc, "text/html").querySelector<HTMLScriptElement>("#webwriter-scoped-registry")
    expect(registryAdapter?.textContent).toBeTruthy()
    expect(registryAdapter?.hasAttribute("class")).toBe(false)
    expect(registryAdapter?.getAttribute("nonce")).toBeTruthy()
    expect(srcdoc.indexOf("webwriter-scoped-registry")).toBeLessThan(srcdoc.indexOf("editor-entry"))
    expect(srcdoc).not.toContain("Demo Widget")
  })

  it("restores original resource URLs before loading an offline document", () => {
    const editor = new DomEditor()
    ;(editor as any).frameDocumentHTML = '<!DOCTYPE html><html><head><script type="application/json" data-webwriter-original-src="/app.js">inline()</script></head><body><img data-webwriter-original-src="photo.png" src="data:image/png;base64,AQID"></body></html>'

    const srcdoc = (editor as any).editorSrcdoc as string

    expect(srcdoc).toContain('<script type="application/json" src="/app.js"></script>')
    expect(srcdoc).toContain('src="photo.png"')
    expect(srcdoc).not.toContain("data-webwriter-original-src")
    expect(srcdoc).not.toContain("<head>null")
  })

  it("persists package additions and removals", async () => {
    const {editor} = await mountEditor()
    vi.spyOn(editor, "execute").mockResolvedValue({update: []})
    vi.spyOn((editor as any).packageRegistry, "getPackage").mockResolvedValue(demoPackage)

    const adding = (editor as any).setPackageInstalled(demoPackage, true) as Promise<unknown>
    await vi.waitFor(() => expect(editor.shadowRoot!.querySelector("iframe")?.getAttribute("srcdoc")).toContain("<!-- frame 1 -->"))
    const addedFrame = editor.shadowRoot!.querySelector("iframe")!
    addedFrame.dispatchEvent(new Event("load"))
    completePendingPackageLoad(editor)
    await adding

    expect(JSON.parse(localStorage.getItem(INSTALLED_PACKAGES_STORAGE_KEY)!)).toEqual([demoPackage])

    const removing = (editor as any).setPackageInstalled(demoPackage, false) as Promise<unknown>
    await vi.waitFor(() => expect(editor.shadowRoot!.querySelector("iframe")?.getAttribute("srcdoc")).toContain("<!-- frame 2 -->"))
    const removedFrame = editor.shadowRoot!.querySelector("iframe")!
    removedFrame.dispatchEvent(new Event("load"))
    completePendingPackageLoad(editor)
    await removing

    expect(JSON.parse(localStorage.getItem(INSTALLED_PACKAGES_STORAGE_KEY)!)).toEqual([])
  })
})
