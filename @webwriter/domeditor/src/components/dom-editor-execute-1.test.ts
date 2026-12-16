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

describe("DomEditor.execute()", () => {
  it("reuses unchanged HTML highlighting on reopen and refreshes changed source", async () => {
    const {editor} = await mountEditor()
    let source = "<p>Hello</p>"
    let holdSource = false
    let resolveSource: ((value: any) => void) | undefined
    vi.spyOn(editor, "execute").mockImplementation(async action => action.type === "beginHTMLSelectionEdit"
      ? holdSource ? new Promise(resolve => {resolveSource = resolve}) : {html: source} as any
      : true)
    const host = editor as any
    await host.setHTMLMode(true)
    await editor.updateComplete
    const highlight = editor.shadowRoot!.querySelector(".html-source-highlight")!
    const token = highlight.querySelector(".tag")!
    expect(token.textContent).toBe("<p")
    await host.setHTMLMode(false)
    await editor.updateComplete
    holdSource = true
    const reopening = host.setHTMLMode(true)
    await editor.updateComplete
    expect(highlight.querySelector(".tag")).toBeNull()
    resolveSource!({html: source})
    await reopening
    holdSource = false
    await editor.updateComplete
    expect(highlight.querySelector(".tag")).toBe(token)
    expect(highlight.textContent).toBe(source + "\n")
    await host.setHTMLMode(false)
    source = "<section>Changed</section>"
    await host.setHTMLMode(true)
    await editor.updateComplete
    expect(highlight.textContent).toBe(source + "\n")
    expect(editor.shadowRoot!.querySelector<HTMLTextAreaElement>(".html-source-input")!.value).toBe(source)
  })

  it("leaves document highlighting and selection alone while hovering, focusing, and refreshing HTML source", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue({html: "<p>Hello</p>"} as any)
    const restore = vi.spyOn(editor as any, "restoreEditorSelection")
    const host = editor as any
    await host.setHTMLMode(true)
    await editor.updateComplete
    execute.mockClear()
    const input = editor.shadowRoot!.querySelector<HTMLTextAreaElement>(".html-source-input")!
    input.dispatchEvent(new MouseEvent("mouseenter"))
    input.dispatchEvent(new FocusEvent("focus"))
    input.dispatchEvent(new MouseEvent("mouseleave"))
    for(let i = 0; i < 3; i++) await host.refreshHTMLSource()
    input.dispatchEvent(new FocusEvent("blur"))
    expect(execute.mock.calls.map(([action]) => action.type)).toEqual(Array(3).fill("beginHTMLSelectionEdit"))
    expect(restore).not.toHaveBeenCalled()
    expect(input.value).toBe("<p>Hello</p>")
    await host.setHTMLMode(false)
    expect(execute).toHaveBeenLastCalledWith({type: "discardHTMLSelectionEdit"})
  })

  it("loads indented HTML as the clean baseline and leaves typing untouched", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue({html: '<div><p>Hello <b>world</b></p></div>'} as any)
    await (editor as any).setHTMLMode(true)
    const formatted = '<div>\n  <p>Hello <b>world</b></p>\n</div>'
    expect((editor as any).htmlSource).toBe(formatted)
    expect((editor as any).htmlOriginalSource).toBe(formatted)
    expect((editor as any).htmlPending).toBe(false)
    await editor.updateComplete
    const input = editor.shadowRoot!.querySelector<HTMLTextAreaElement>(".html-source-input")!
    const draft = '<div><p>Edited'
    input.value = draft
    input.dispatchEvent(new InputEvent("input", {bubbles: true}))
    expect((editor as any).htmlSource).toBe(draft)
    expect((editor as any).htmlPending).toBe(true)
    expect(execute).toHaveBeenCalledWith({type: "setHTMLSelectionEditPending", pending: true})
    input.value = formatted
    input.dispatchEvent(new InputEvent("input", {bubbles: true}))
    expect((editor as any).htmlPending).toBe(false)
  })

  it("shows the HTML view in a fixed-height console below the editor and toolbox", async () => {
    const {editor} = await mountEditor()
    vi.spyOn(editor, "execute").mockResolvedValue({html: "<p>Hello</p>"} as any)
    const root = editor.shadowRoot!
    const panel = root.querySelector<HTMLElement>(".bottom-detail-panel")!
    expect(panel.previousElementSibling?.localName).toBe("dom-editor-toolbox")
    expect(getComputedStyle(panel).gridRow).toBe("4")
    expect(getComputedStyle(panel).gridColumn).toBe("1 / -1")
    expect(panel.inert).toBe(true)
    expect(getComputedStyle(panel).gridTemplateRows).toBe("0fr")
    expect(getComputedStyle(panel).transition).not.toContain("grid-template-rows")
    expect(getComputedStyle(editor).overflow).toBe("clip")
    await (editor as any).setHTMLMode(true)
    await editor.updateComplete
    expect(panel.inert).toBe(false)
    expect(panel.getAttribute("aria-hidden")).toBeNull()
    expect(getComputedStyle(panel).gridTemplateRows).toBe("1fr")
    expect(panel.textContent).not.toContain("Selected HTML")
    expect(getComputedStyle(root.querySelector(".html-source-editor")!).height).toBe("300px")
    expect(getComputedStyle(root.querySelector(".html-source-field")!).height).toBe("100%")
    const input = root.querySelector<HTMLTextAreaElement>(".html-source-input")!
    const highlight = root.querySelector<HTMLElement>(".html-source-highlight")!
    expect(input.value).toBe("<p>Hello</p>")
    expect(input.getAttribute("wrap")).toBeNull()
    for(const element of [input, highlight]) {
      expect(getComputedStyle(element).whiteSpace).toBe("pre-wrap")
      expect(getComputedStyle(element).overflowWrap).toBe("anywhere")
      expect(getComputedStyle(element).overflowX).toBe("hidden")
    }
    await (editor as any).setHTMLMode(false)
    await editor.updateComplete
    expect(root.querySelector(".bottom-detail-panel")).toBe(panel)
    expect(panel.inert).toBe(true)
    expect(panel.getAttribute("aria-hidden")).toBeNull()
  })

  it("refreshes HTML source colors on input and external updates without replacing the textarea", async () => {
    const {editor} = await mountEditor()
    vi.spyOn(editor, "execute").mockResolvedValue({html: '<p title="hello">Text</p>'} as any)
    await (editor as any).setHTMLMode(true)
    await editor.updateComplete
    const root = editor.shadowRoot!
    const input = root.querySelector<HTMLTextAreaElement>(".html-source-input")!
    const highlight = root.querySelector<HTMLElement>(".html-source-highlight")!
    expect(highlight.textContent).toBe('<p title="hello">Text</p>\n')
    expect(highlight.querySelector(".attribute")?.textContent).toBe("title")
    input.focus()
    input.value = '<my-widget label="unfinished'
    input.setSelectionRange(12, 12)
    input.dispatchEvent(new InputEvent("input", {bubbles: true, isComposing: true}))
    await editor.updateComplete
    expect(root.querySelector(".html-source-input")).toBe(input)
    expect(root.activeElement).toBe(input)
    expect(input.selectionStart).toBe(12)
    expect(highlight.textContent).toBe(input.value + "\n")
    expect(highlight.querySelector(".value")?.textContent).toBe('"unfinished')
    input.scrollTop = 24
    input.scrollLeft = 40
    input.dispatchEvent(new Event("scroll"))
    await new Promise(resolve => requestAnimationFrame(resolve))
    expect(highlight.scrollTop).toBe(24)
    expect(highlight.scrollLeft).toBe(40)
    ;(editor as any).htmlSource = '<img src=x onerror="alert(1)">\n'
    await editor.updateComplete
    expect(input.value).toBe((editor as any).htmlSource)
    expect(highlight.textContent).toBe((editor as any).htmlSource + "\n")
    expect(highlight.querySelector("img")).toBeNull()
    expect(highlight.getAttribute("aria-hidden")).toBe("true")
  })

  it("colors large source with bounded native ranges while retaining exact text, input identity and selection", async () => {
    const highlights = new Map<string, Set<Range>>()
    vi.stubGlobal("CSS", Object.assign(Object.create(CSS), {highlights}))
    vi.stubGlobal("Highlight", class extends Set<Range> {})
    const {editor} = await mountEditor()
    const source = Array.from({length: 1000}, (_, index) => `<p title="${index}">Line ${index} &amp; text</p>`).join("\n")
    vi.spyOn(editor, "execute").mockResolvedValue({html: source} as any)
    const host = editor as any
    await host.setHTMLMode(true)
    await editor.updateComplete
    await new Promise(resolve => requestAnimationFrame(resolve))
    const input = editor.shadowRoot!.querySelector<HTMLTextAreaElement>(".html-source-input")!
    const highlight = editor.shadowRoot!.querySelector<HTMLElement>(".html-source-highlight")!
    input.setSelectionRange(30000, 30010)
    expect(input.value).toBe(source)
    expect(highlight.textContent).toBe(source + "\n")
    expect(highlight.querySelectorAll("span")).toHaveLength(0)
    const ranges = Array.from(highlights.values()).flatMap(ranges => Array.from(ranges))
    expect(ranges.length).toBeGreaterThan(0)
    expect(ranges.length).toBeLessThan(2000)
    expect(ranges.every(range => highlight.contains(range.startContainer) && range.toString().length > 0)).toBe(true)
    const text = ranges[0].startContainer
    input.scrollTop = 40
    input.dispatchEvent(new Event("scroll"))
    await new Promise(resolve => requestAnimationFrame(resolve))
    expect(highlight.textContent).toBe(source + "\n")
    expect(highlight.contains(text)).toBe(true)
    expect(editor.shadowRoot!.querySelector(".html-source-input")).toBe(input)
    expect([input.selectionStart, input.selectionEnd]).toEqual([30000, 30010])
    const colors = highlights.get("webwriter-html-tag")
    input.value = source.slice(0, 30000) + "x" + source.slice(30010)
    input.setSelectionRange(30001, 30001)
    input.dispatchEvent(new InputEvent("input", {bubbles: true}))
    await editor.updateComplete
    await new Promise(resolve => requestAnimationFrame(resolve))
    expect(highlight.textContent).toBe(input.value + "\n")
    expect(highlights.get("webwriter-html-tag")).toBe(colors)
    expect(input.selectionStart).toBe(30001)
    editor.remove()
    expect(highlights.size).toBe(0)
  })

  it("retains large-source syntax colors when native highlights are unavailable", async () => {
    vi.stubGlobal("Highlight", undefined)
    const {editor} = await mountEditor()
    const source = Array.from({length: 700}, () => '<p title="plain">Text &amp; more</p>').join("\n")
    vi.spyOn(editor, "execute").mockResolvedValue({html: source} as any)
    await (editor as any).setHTMLMode(true)
    await editor.updateComplete
    const highlight = editor.shadowRoot!.querySelector<HTMLElement>(".html-source-highlight")!
    expect(highlight.textContent).toBe(source + "\n")
    expect(highlight.querySelector(".attribute")?.textContent).toBe("title")
  })

  it("posts an action and resolves with the completion result", async () => {
    const {editor, iframe, editorWindow} = await mountEditor()
    const postMessage = vi.spyOn(editorWindow, "postMessage").mockImplementation((message: any) => {
      window.dispatchEvent(new MessageEvent("message", {
        data: {
          type: executeCompleteEvent,
          detail: {requestId: message.requestId, result: "done"},
        },
        source: editorWindow,
      }))
    })
    const completed = vi.fn()
    editor.addEventListener(executeCompleteEvent, completed)

    await expect(editor.execute({type: "lift"})).resolves.toBe("done")
    expect(postMessage).toHaveBeenCalledWith({type: "lift", requestId: "1", bridgeNonce: expect.any(String)}, window.location.origin)
    expect(completed).toHaveBeenCalledWith(expect.objectContaining({detail: {requestId: "1", result: "done"}}))
    expect(editor.shadowRoot?.contains(iframe)).toBe(true)
  })

  it("rejects with the error returned by the inner editor", async () => {
    const {editor, editorWindow} = await mountEditor()
    vi.spyOn(editorWindow, "postMessage").mockImplementation((message: any) => {
      window.dispatchEvent(new MessageEvent("message", {
        data: {
          type: executeFailureEvent,
          detail: {
            requestId: message.requestId,
            error: {name: "NotAllowedError", message: "Clipboard access denied"},
          },
        },
        source: editorWindow,
      }))
    })

    await expect(editor.execute({type: "copy"})).rejects.toMatchObject({
      name: "NotAllowedError",
      message: "Clipboard access denied",
    })
  })

  it("waits for package resources before posting an action", async () => {
    const editor = new DomEditor()
    Object.assign(editor, {frameStarted: true})
    document.body.append(editor)
    await editor.updateComplete
    const iframe = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.editor-frame")!
    const editorWindow = iframe.contentWindow!
    const postMessage = vi.spyOn(editorWindow, "postMessage").mockImplementation(() => undefined)
    const execution = editor.execute({type: "lift"})
    iframe.dispatchEvent(new Event("load"))

    const loadCall = postMessage.mock.calls.find(([message]) => message?.type === loadWidgetsMessage)
    expect(loadCall).toBeDefined()
    expect(postMessage.mock.calls.some(([message]) => message?.type === "lift")).toBe(false)

    window.dispatchEvent(new MessageEvent("message", {
      data: {
        type: executeCompleteEvent,
        detail: {requestId: loadCall![0].requestId, result: undefined},
        bridgeNonce: loadCall![0].bridgeNonce,
      },
      source: editorWindow,
      origin: window.location.origin,
    }))
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({type: "lift", requestId: expect.any(String)}),
      expect.any(String),
    ))

    const actionCall = postMessage.mock.calls.find(([message]) => message?.type === "lift")!
    window.dispatchEvent(new MessageEvent("message", {
      data: {
        type: executeCompleteEvent,
        detail: {requestId: actionCall[0].requestId, result: "done"},
        bridgeNonce: actionCall[0].bridgeNonce,
      },
      source: editorWindow,
      origin: window.location.origin,
    }))
    await expect(execution).resolves.toBe("done")
  })

  it("reports a failed package load but allows subsequent snapshots for saving and refresh", async () => {
    const editor = new DomEditor()
    Object.assign(editor, {frameStarted: true})
    document.body.append(editor)
    await editor.updateComplete
    const iframe = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.editor-frame")!
    const editorWindow = iframe.contentWindow!
    const postMessage = vi.spyOn(editorWindow, "postMessage").mockImplementation(() => undefined)
    const execution = editor.execute({type: "lift"})
    iframe.dispatchEvent(new Event("load"))

    const loadCall = postMessage.mock.calls.find(([message]) => message?.type === loadWidgetsMessage)
    expect(loadCall).toBeDefined()
    window.dispatchEvent(new MessageEvent("message", {
      data: {
        type: executeFailureEvent,
        detail: {
          requestId: loadCall![0].requestId,
          error: {name: "NetworkError", message: "widget script failed to load"},
        },
        bridgeNonce: loadCall![0].bridgeNonce,
      },
      source: editorWindow,
      origin: window.location.origin,
    }))

    await expect(execution).rejects.toMatchObject({
      name: "NetworkError",
      message: "widget script failed to load",
    })
    expect((editor as any).packageError).toBe("widget script failed to load")
    const snapshot = editor.execute({type: "snapshotState"})
    await vi.waitFor(() => expect(postMessage.mock.calls.some(([message]) => message.type === "snapshotState")).toBe(true))
    const snapshotCall = postMessage.mock.calls.find(([message]) => message.type === "snapshotState")![0]
    window.dispatchEvent(new MessageEvent("message", {
      data: {type: executeCompleteEvent, detail: {requestId: snapshotCall.requestId, result: {update: []}}, bridgeNonce: snapshotCall.bridgeNonce},
      source: editorWindow,
      origin: window.location.origin,
    }))
    await expect(snapshot).resolves.toEqual({update: []})
  })

  it("does not post an action aborted while the editor frame is initializing", async () => {
    const editor = new DomEditor()
    Object.assign(editor, {frameStarted: true})
    document.body.append(editor)
    await editor.updateComplete
    const iframe = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.editor-frame")!
    const postMessage = wirePackageLoadCompletion(iframe.contentWindow!)
    const controller = new AbortController()

    const execution = editor.execute({type: "lift"}, {signal: controller.signal})
    controller.abort(new DOMException("Cancelled", "AbortError"))
    iframe.dispatchEvent(new Event("load"))

    await expect(execution).rejects.toMatchObject({name: "AbortError"})
    expect(postMessage.mock.calls.some(([message]) => message?.type === "lift")).toBe(false)
  })

  it("rejects an action when the editor does not answer before the deadline", async () => {
    const {editor, editorWindow} = await mountEditor()
    vi.spyOn(editorWindow, "postMessage").mockImplementation(() => undefined)
    vi.useFakeTimers()
    try {
      const execution = editor.execute({type: "lift"})
      const rejection = expect(execution).rejects.toThrow("did not respond in time")
      await Promise.resolve()
      await vi.advanceTimersByTimeAsync(15_000)
      await rejection
    }
    finally {
      vi.useRealTimers()
    }
  })

  it("inserts a paragraph from the Start ribbon", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    const paragraph = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-drawer[label="Elements"] ribbon-button[label="Paragraph"]')!
    await paragraph.updateComplete
    paragraph.shadowRoot!.querySelector("button")!.click()

    expect(execute).toHaveBeenCalledWith({type: "insertElement", tag: "p"})
  })

  it("does not open or switch the toolbox for inserted elements or video warnings", async () => {
    const {editor, editorWindow} = await mountEditor()
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    const details = [
      {path: [{path: [], name: "Document"}, {path: [0], name: "Image"}], nodeSelected: true,
        inserted: true, media: {type: "picture", attributes: {alt: "Diagram"}}},
      {path: [{path: [], name: "Document"}, {path: [1], name: "Widget", icon: "Packages"}], nodeSelected: true, inserted: true},
      {path: [{path: [], name: "Document"}, {path: [2], name: "Video"}], nodeSelected: true,
        media: {type: "video", attributes: {src: "movie.mp4"}, videoPlaybackWarning: "unsupported"}},
    ]
    for(const activeTool of [null, "AI"] as const) {
      toolbox.selectTool(activeTool)
      for(const detail of details) {
        window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: {type: selectionChangeEvent, detail}}))
        await editor.updateComplete
        await toolbox.updateComplete
        expect(toolbox.activeTool).toBe(activeTool)
      }
    }
  })

  it("does not expand a collapsed toolbox for a video warning", async () => {
    const {editor, editorWindow} = await mountEditor()
    const host = editor as any
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    host.narrowLayout = true
    host.mathSelection = {active: true, display: "inline"}
    toolbox.selectTool("Edit")
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.collapsed).toBe(true)
    window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: {type: selectionChangeEvent, detail: {
      path: [{path: [], name: "Document"}, {path: [0], name: "Video"}], nodeSelected: true,
      media: {type: "video", attributes: {src: "movie.mp4"}, videoPlaybackWarning: "unsupported"},
      math: {active: true, display: "inline"},
    }}}))
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.activeTool).toBe("Edit")
    expect(toolbox.collapsed).toBe(true)
    expect(host.mathKeyboardHidden).toBe(false)
  })

  it("does not auto-open contextual tools while collapsed, even with the breadcrumb shown", async () => {
    const {editor, editorWindow} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    ribbon.expanded = false
    await ribbon.updateComplete
    await editor.updateComplete
    for(const visible of [false, true]) {
      ribbon.dispatchEvent(new CustomEvent("breadcrumb-visibility-change", {detail: {visible}}))
      await editor.updateComplete
      window.dispatchEvent(new MessageEvent("message", {
        data: {type: selectionChangeEvent, detail: {
          inserted: true,
          path: [{path: [], name: "Document"}, {path: [0], name: "Image"}],
          nodeSelected: true,
          media: {type: "picture", attributes: {alt: "Diagram"}},
        }}, source: editorWindow,
      }))
      await editor.updateComplete
      expect(toolbox.activeTool).toBeNull()
      expect(toolbox.hidden).toBe(!visible)
    }
  })

  it("refreshes inline styles when Edit opens and the selected element changes", async () => {
    const {editor, editorWindow} = await mountEditor()
    let width: string | null = "120px"
    const execute = vi.spyOn(editor, "execute").mockImplementation(async action => {
      if(action.type === "getStyleState") return {
        target: {localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml"},
        inline: width ? {width: {value: width, priority: ""}} : {},
        authoredProperties: width ? ["width", "margin", "margin-top", 1] : [],
        computed: {width: "300px"}, context: {display: "block", parentDisplay: "block", floatLeftForcedRight: width === "120px", floatRightInFlow: width === "240px"},
      }
    })
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.selectTool(null)
    toolbox.selectTool("Edit")
    await vi.waitFor(() => expect(toolbox.elementStyle.inline.width?.value).toBe("120px"))
    expect(toolbox.elementStyle.context.floatLeftForcedRight).toBe(true)
    expect(toolbox.elementStyle.authoredProperties).toEqual(["width", "margin", "margin-top"])
    width = "240px"
    window.dispatchEvent(new MessageEvent("message", {
      data: {type: selectionChangeEvent, detail: {path: [{path: [], name: "Document"}, {path: [1], name: "Paragraph"}]}},
      source: editorWindow,
    }))
    await vi.waitFor(() => expect(toolbox.elementStyle.inline.width?.value).toBe("240px"))
    expect(toolbox.elementStyle.context.floatLeftForcedRight).toBe(false)
    expect(toolbox.elementStyle.context.floatRightInFlow).toBe(true)
    width = null
    window.dispatchEvent(new MessageEvent("message", {
      data: {type: selectionChangeEvent, detail: {path: [{path: [], name: "Document"}, {path: [2], name: "Paragraph"}]}},
      source: editorWindow,
    }))
    await vi.waitFor(() => expect(toolbox.elementStyle.inline.width).toBeUndefined())
    expect(toolbox.elementStyle.authoredProperties).toEqual([])
    expect(execute.mock.calls.filter(([action]) => action.type === "getStyleState").length).toBeGreaterThanOrEqual(3)
  })

  it("styles the selected media figure through the regular Style drawer", async () => {
    const {editor, editorWindow} = await mountEditor()
    const figure = {
      target: {localName: "figure", namespaceURI: "http://www.w3.org/1999/xhtml"},
      inline: {}, computed: {}, context: {display: "block", parentDisplay: "block"},
    }
    const execute = vi.spyOn(editor, "execute").mockImplementation(async action => {
      if(action.type === "getStyleState") return figure
    })
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.selectTool(null)
    toolbox.selectTool("Edit")
    window.dispatchEvent(new MessageEvent("message", {
      data: {type: selectionChangeEvent, detail: {path: [{path: [], name: "Document"}, {path: [0], name: "Figure"}], nodeSelected: true}},
      source: editorWindow,
    }))
    await (editor as any).refreshElementStyleState()
    await editor.updateComplete
    await vi.waitFor(() => expect(toolbox.elementStyle.target?.localName).toBe("figure"))
    await toolbox.updateComplete
    const drawer = toolbox.shadowRoot!.querySelector<HTMLElement>('ribbon-drawer[label="Style"]')!
    expect(drawer.querySelector('[aria-label="Style target"]')).toBeNull()
    const control = drawer.querySelector<HTMLElement>("element-style-editor")!
    control.dispatchEvent(new CustomEvent("element-style-change", {
      detail: {styles: {"background-color": "green"}}, bubbles: true, composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({type: "setStyle", styles: {"background-color": "green"}, topLevel: true})
  })

  it("keeps the popup content Style target through the bridge and sends a scoped preset", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockImplementation(async action => {
      if(action.type === "getStyleState") return {
        target: {localName: "div", namespaceURI: "http://www.w3.org/1999/xhtml", popupRole: "content"},
        inline: {}, computed: {}, context: {display: "flex", parentDisplay: "block"},
      }
    })
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.selectTool(null); toolbox.selectTool("Edit")
    await vi.waitFor(() => expect(toolbox.elementStyle.target?.popupRole).toBe("content"))
    await toolbox.updateComplete
    const styleEditor = toolbox.shadowRoot!.querySelector<ElementStyleEditor>('ribbon-drawer[label="Style"] element-style-editor[show-presets]')!
    await styleEditor.updateComplete
    styleEditor.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Blue style preset"]')!.click()
    await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({type: "setStyle", topLevel: true, boxPreset: true,
      styles: expect.objectContaining({"background-color": expect.any(Object), "box-shadow": expect.any(Object)})}))
    const command = execute.mock.calls.find(([action]) => action.type === "setStyle")![0]
    if(command.type !== "setStyle") throw new Error("The preset did not set styles")
    expect(Object.keys(command.styles)).not.toContain("padding")
    expect(Object.keys(command.styles)).not.toContain("border-radius")
  })

  it("retains board grouping state through the bridge and routes grouping commands from the style drawer", async () => {
    const {editor} = await mountEditor()
    const grouping = {grouped: false, canCreate: true, canUngroup: true, canJoinLeft: true, canJoinRight: false}
    const execute = vi.spyOn(editor, "execute").mockImplementation(async action => {
      if(action.type === "getStyleState") return {target: {localName: "section", namespaceURI: "http://www.w3.org/1999/xhtml", grouping},
        inline: {}, computed: {}, context: {display: "flex", parentDisplay: "flex"}}
    })
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.selectTool(null); toolbox.selectTool("Edit")
    await vi.waitFor(() => expect(toolbox.elementStyle.target?.grouping).toEqual(grouping))
    toolbox.dispatchEvent(new CustomEvent("layout-action", {detail: {type: "setBoardGrouping", mode: "left"}, bubbles: true, composed: true}))
    expect(execute).toHaveBeenCalledWith({type: "setBoardGrouping", mode: "left"})
  })

  it("applies a box preset in one style command", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    const styles = {
      "background-color": {value: "#deebf7", priority: ""},
      "border-width": {value: "1px", priority: ""},
      "border-style": {value: "solid", priority: ""},
      "border-color": {value: "#5b9bd5", priority: ""},
    }
    toolbox.dispatchEvent(new CustomEvent("element-style-change", {detail: {styles}, bubbles: true, composed: true}))
    expect(execute.mock.calls.filter(([action]) => action.type === "setStyle")).toEqual([[{type: "setStyle", styles}]])
  })

  it("routes every Edit toolbox style command to the top-level container", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    for(const detail of [
      {styles: {padding: "4px"}},
      {styles: {"text-align": "center"}},
      {styles: {color: "red"}, selectionType: {localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml"}},
    ]) {
      toolbox.dispatchEvent(new CustomEvent("element-style-change", {detail, bubbles: true, composed: true}))
      expect(execute).toHaveBeenCalledWith({type: "setStyle", topLevel: true, styles: detail.styles})
    }
    await (editor as any).refreshElementStyleState()
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({type: "getStyleState", topLevel: true}))
  })

  it("preserves Fill viewport state across the frame bridge and forwards its toggle", async () => {
    const {editor} = await mountEditor()
    const style = {target: {localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml", fillViewport: true, canFillViewport: true}, inline: {}, computed: {}, context: {display: "block", parentDisplay: "block"}}
    const execute = vi.spyOn(editor, "execute").mockImplementation(async action => action.type === "getStyleState" ? style : undefined)
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.selectTool("Edit")
    await (editor as any).refreshElementStyleState()
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.elementStyle.target).toMatchObject({fillViewport: true, canFillViewport: true})
    toolbox.dispatchEvent(new CustomEvent("layout-action", {detail: {type: "setFillViewport", enabled: false}}))
    expect(execute).toHaveBeenCalledWith({type: "setFillViewport", enabled: false})
  })

  it("routes media crop fields to the selected media instead of its top-level container", async () => {
    const {editor} = await mountEditor()
    const style = {target: {localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml"}, inline: {}, computed: {}, context: {display: "block", parentDisplay: "block"}}
    const execute = vi.spyOn(editor, "execute").mockImplementation(async action => action.type === "getStyleState" ? style : undefined)
    Object.assign(editor, {mediaSelection: {type: "picture", attributes: {style: "object-view-box: inset(10%)"}}, elementStyle: style})
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.selectTool("Edit")
    await editor.updateComplete
    await toolbox.updateComplete
    const field = toolbox.shadowRoot!.querySelector('[data-specialized="picture"] element-style-editor')!
    field.dispatchEvent(new CustomEvent("element-style-change", {
      detail: {property: "object-view-box", mutation: {value: "inset(20%)", priority: ""}}, bubbles: true, composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({type: "setMediaCrop", crop: {value: "inset(20%)", priority: ""}})
    expect(execute.mock.calls.some(([action]) => action.type === "setStyle")).toBe(false)
  })

  it("loads Style-pane state lazily and routes inline style changes", async () => {
    const {editor} = await mountEditor()
    let display = "block"
    const execute = vi.spyOn(editor, "execute").mockImplementation(async action => {
      if(action.type === "getStyleState") return {
        target: {localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml"},
        inline: display === "block" ? {} : {display: {value: display, priority: ""}},
        computed: {display},
        context: {display, parentDisplay: "block"},
      }
      if(action.type === "setStyle") {
        const mutation = action.styles.display
        display = typeof mutation === "string" ? mutation : mutation?.value ?? "block"
      }
    })
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.showStyleToolbox = true
    await toolbox.updateComplete
    const styleButton = toolbox.shadowRoot!.querySelector<HTMLButtonElement>('button[data-tool="Style"]')!

    expect(toolbox.elementStyle.target).toBeNull()
    toolbox.dispatchEvent(new CustomEvent("element-style-change", {
      detail: {property: "display", mutation: {value: "flex", priority: ""}},
      bubbles: true,
      composed: true,
    }))
    await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({
      type: "setStyle",
      styles: {display: {value: "flex", priority: ""}},
    }))

    styleButton.click()
    await vi.waitFor(() => expect(execute).toHaveBeenCalledWith(expect.objectContaining({
      type: "getStyleState",
      properties: expect.arrayContaining(["display", "width", "color", "cursor"]),
    })))
    await (editor as any).refreshElementStyleState()
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.elementStyle.target?.localName).toBe("p")

    const position = toolbox.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Position & Form"]')!
    const basic = position.querySelector("element-style-editor")!
    await basic.updateComplete
    const fieldset = basic.shadowRoot!.querySelector<HTMLFieldSetElement>("fieldset")!
    expect(fieldset.disabled).toBe(false)

    fieldset.dispatchEvent(new MouseEvent("mouseenter"))
    fieldset.dispatchEvent(new MouseEvent("mouseleave"))
    expect(execute).toHaveBeenCalledWith({type: "hoverStyleTarget", hovered: true})
    expect(execute).toHaveBeenCalledWith({type: "hoverStyleTarget", hovered: false})

    toolbox.dispatchEvent(new CustomEvent("element-style-change", {
      detail: {property: "display", mutation: {value: "grid", priority: ""}},
      bubbles: true,
      composed: true,
    }))
    await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({
      type: "setStyle",
      styles: {display: {value: "grid", priority: ""}},
    }))
    await vi.waitFor(() => expect(toolbox.elementStyle.inline.display?.value).toBe("grid"))

    toolbox.dispatchEvent(new CustomEvent("element-style-change", {
      detail: {property: "text-align", mutation: "center"},
      bubbles: true,
      composed: true,
    }))
    await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({
      type: "setBlockStyle",
      styles: {"text-align": "center"},
    }))
  })

  it("pins selected HTML persistently and inserts saved user snippets through the normal insertion command", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue({html: '<p class="authored">First</p>', label: "First"})
    const action = (label: string) => editor.shadowRoot!.querySelector("app-ribbon")!.dispatchEvent(new CustomEvent("ribbon-button-click", {detail: {label}, bubbles: true, composed: true}))
    action("pin-snippet")
    await vi.waitFor(() => expect(loadAppSettings().userSnippets).toHaveLength(1))
    expect(execute).toHaveBeenCalledWith({type: "getSnippet"})
    execute.mockResolvedValue({html: "<section>Second</section>", label: "Second"})
    action("pin-snippet")
    await vi.waitFor(() => expect(loadAppSettings().userSnippets).toHaveLength(2))
    const snippets = loadAppSettings().userSnippets
    expect(snippets.map(snippet => snippet.label)).toEqual(["Second", "First"])
    expect(snippets[0].id).not.toBe(snippets[1].id)
    execute.mockResolvedValue(undefined)
    action(`user-snippet:${snippets[1].id}`)
    await vi.waitFor(() => expect(execute).toHaveBeenLastCalledWith({type: "insert", html: '<p class="authored">First</p>'}))
    expect(loadAppSettings().userSnippets).toEqual(snippets)
    execute.mockClear()
    action(`remove-user-snippet:${snippets[1].id}`)
    expect(loadAppSettings().userSnippets).toEqual([snippets[0]])
    action(`remove-user-snippet:${snippets[0].id}`)
    expect(loadAppSettings().userSnippets).toEqual([])
    expect(execute).not.toHaveBeenCalled()
  })

  it.each([
    [true, "Enter", "icon"], [true, "blur", "icon"], [false, "Enter", "icon"], [false, "blur", "icon"],
    [true, "Enter", "menu"], [true, "blur", "menu"], [false, "Enter", "menu"], [false, "blur", "menu"],
    [true, "button", "icon"], [false, "button", "icon"], [true, "button", "menu"], [false, "button", "menu"],
  ] as const)("names newly added snippets inline with expanded=%s, confirmation=%s, and source=%s", async (expanded, confirmation, source) => {
    const {editor} = await mountEditor()
    const focusEditor = vi.spyOn(editor as any, "focusEditor").mockImplementation(() => {})
    const execute = vi.spyOn(editor, "execute").mockResolvedValue({html: "<p>Selected content</p>", label: "Selected content"})
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    ribbon.expanded = expanded
    ribbon.menuOpen = !expanded
    await ribbon.updateComplete

    let controls: RibbonButton | RibbonMenu
    if(expanded) {
      controls = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Snippets"]')!
    }
    else {
      const root = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
      await root.updateComplete
      root.shadowRoot!.querySelector<HTMLButtonElement>('[title="Packages"]')!.click()
      await root.updateComplete
      controls = root.shadowRoot!.querySelector<RibbonMenu>(".submenu ribbon-menu")!
    }
    await controls.updateComplete
    if(source === "icon") controls.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Add snippet"]')!.click()
    else {
      controls.shadowRoot!.querySelector<HTMLButtonElement>(expanded ? ".main-button" : '[title="Snippets"]')!.click()
      await controls.updateComplete
      const menu = controls.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
      await menu.updateComplete
      menu.shadowRoot!.querySelector<HTMLButtonElement>('[title="Add snippet"]')!.click()
    }

    const nameInput = () => controls.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")?.shadowRoot?.querySelector<HTMLTextAreaElement>(".item-label-input")
    await vi.waitFor(() => expect(nameInput()).toBeTruthy())
    const input = nameInput()!
    expect((input.getRootNode() as ShadowRoot).activeElement).toBe(input)
    expect(input.value).toBe("Selected content")
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length])
    expect(input.closest("button")).toBeNull()
    expect(getComputedStyle(input).borderWidth).toBe("0px")
    expect(getComputedStyle(input).backgroundColor).toBe("transparent")
    expect(getComputedStyle(input).overflow).toBe("hidden")
    const menu = controls.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    const confirm = menu.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Confirm snippet name"]')!
    expect(confirm).not.toBeNull()
    expect(menu.shadowRoot!.querySelector('[aria-label="Remove Selected content"]')).toBeNull()
    focusEditor.mockClear()

    input.value = "My lesson example"
    if(confirmation === "Enter") {
      const enter = new KeyboardEvent("keydown", {key: "Enter", bubbles: true, composed: true, cancelable: true})
      input.dispatchEvent(enter)
      expect(enter.defaultPrevented).toBe(true)
    }
    else if(confirmation === "button") {
      const down = new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true})
      confirm.dispatchEvent(down)
      expect(down.defaultPrevented).toBe(true)
      expect(menu.shadowRoot!.activeElement).toBe(input)
      confirm.click()
    }
    else input.blur()
    await vi.waitFor(() => expect(loadAppSettings().userSnippets[0]?.label).toBe("My lesson example"))
    await vi.waitFor(() => expect(nameInput()).toBeNull())
    expect(focusEditor).not.toHaveBeenCalledWith(true)
    expect(controls.shadowRoot!.querySelector<HTMLButtonElement>(expanded ? ".main-button" : '[title="Snippets"]')!.getAttribute("aria-expanded")).toBe("true")
    if(!expanded) expect(ribbon.menuOpen).toBe(true)
    expect(menu.shadowRoot!.querySelector('[aria-label="Confirm snippet name"]')).toBeNull()
    expect(menu.shadowRoot!.querySelector('[aria-label="Remove My lesson example"]')).not.toBeNull()
    if(confirmation !== "blur") expect(menu.shadowRoot!.activeElement).toBe(menu.shadowRoot!.querySelector('[title="My lesson example"]'))
    expect(loadAppSettings().userSnippets[0].html).toBe("<p>Selected content</p>")
    expect(execute).toHaveBeenCalledWith({type: "getSnippet"})
    expect(execute.mock.calls.some(([action]) => action.type === "insert")).toBe(false)
  })

  it("saves a pending name before another add and ignores confirmation of a removed snippet", async () => {
    const {editor} = await mountEditor()
    vi.spyOn(editor as any, "focusEditor").mockImplementation(() => {})
    const getSnippet = vi.fn()
      .mockResolvedValueOnce({html: "<p>First</p>", label: "First"})
      .mockResolvedValueOnce({html: "<p>Second</p>", label: "Second"})
    vi.spyOn(editor, "execute").mockImplementation(async action => action.type === "getSnippet" ? getSnippet() : undefined)
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    await ribbon.updateComplete
    const snippets = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Snippets"]')!
    await snippets.updateComplete
    const add = snippets.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Add snippet"]')!
    const menu = () => snippets.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    const nameInput = () => menu().shadowRoot?.querySelector<HTMLTextAreaElement>("textarea")
    add.click()
    await vi.waitFor(() => expect(nameInput()?.value).toBe("First"))
    nameInput()!.value = "First renamed"
    add.click()
    await vi.waitFor(() => expect(nameInput()?.value).toBe("Second"))
    expect(loadAppSettings().userSnippets.map(snippet => snippet.label)).toEqual(["Second", "First renamed"])
    const removedInput = nameInput()!
    removedInput.value = "Removed name"
    ribbon.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label: `remove-user-snippet:${loadAppSettings().userSnippets[0].id}`}, bubbles: true, composed: true,
    }))
    removedInput.dispatchEvent(new FocusEvent("blur"))
    await vi.waitFor(() => expect(loadAppSettings().userSnippets.map(snippet => snippet.label)).toEqual(["First renamed"]))
  })

  it.each([249, 250, 251])("enforces the snippet name limit when storing defaults and rename events (length: %s)", async length => {
    const {editor} = await mountEditor()
    vi.spyOn(editor as any, "focusEditor").mockImplementation(() => {})
    vi.spyOn(editor, "execute").mockResolvedValue({html: "<p>Saved</p>", label: "Default ".repeat(40)})
    await (editor as any).pinSnippet()
    const saved = loadAppSettings().userSnippets[0]
    expect(saved.label).toBe("Default ".repeat(40).slice(0, 250))
    const label = "x".repeat(length)
    editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!.dispatchEvent(new CustomEvent("ribbon-label-change", {
      detail: {action: `user-snippet:${saved.id}`, label}, bubbles: true, composed: true,
    }))
    expect(loadAppSettings().userSnippets[0]).toEqual({...saved, label: label.slice(0, 250)})
  })

  it("ignores pinning a selection with no snippet target", async () => {
    const {editor} = await mountEditor()
    vi.spyOn(editor, "execute").mockResolvedValue(null)
    await (editor as any).pinSnippet()
    expect(loadAppSettings().userSnippets).toEqual([])
  })

  it("stores identical snippet HTML only once, including concurrent requests", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue({html: "<p>Saved</p>", label: "Saved"})
    await Promise.all([(editor as any).pinSnippet(), (editor as any).pinSnippet()])
    const saved = loadAppSettings().userSnippets
    expect(saved).toHaveLength(1)
    execute.mockResolvedValue({html: "<p>Saved</p>", label: "Different label"})
    await (editor as any).pinSnippet()
    expect(loadAppSettings().userSnippets).toEqual(saved)
    execute.mockResolvedValue({html: '<p class="different">Saved</p>', label: "Saved"})
    await (editor as any).pinSnippet()
    expect(loadAppSettings().userSnippets.map(snippet => snippet.html)).toEqual(['<p class="different">Saved</p>', "<p>Saved</p>"])
  })

  it.each([true, false])("routes snippet hover and dropdown focus to an editor preview without storing content (expanded=%s)", async expanded => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    for(const hovered of [true, false]) ribbon.dispatchEvent(new CustomEvent("snippet-hover-change", {detail: {hovered}, bubbles: true, composed: true}))
    expect(execute.mock.calls.map(([action]) => action)).toEqual([{type: "hoverSnippet", hovered: true}, {type: "hoverSnippet", hovered: false}])
    ribbon.dispatchEvent(new CustomEvent("insertion-hover-change", {detail: {hovered: true, tag: "p"}, bubbles: true, composed: true}))
    ribbon.dispatchEvent(new CustomEvent("insertion-hover-change", {detail: {hovered: false}, bubbles: true, composed: true}))
    expect(execute.mock.calls.slice(2).map(([action]) => action)).toEqual([
      {type: "hoverInsertion", hovered: true, tag: "p"}, {type: "hoverInsertion", hovered: false},
    ])
    ribbon.expanded = expanded
    ribbon.menuOpen = !expanded
    await ribbon.updateComplete
    let controls: RibbonButton | RibbonMenu
    if(expanded) controls = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Snippets"]')!
    else {
      const root = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
      await root.updateComplete
      root.shadowRoot!.querySelector<HTMLButtonElement>('[title="Packages"]')!.click()
      await root.updateComplete
      controls = root.shadowRoot!.querySelector<RibbonMenu>(".submenu ribbon-menu")!
    }
    await controls.updateComplete
    controls.shadowRoot!.querySelector<HTMLButtonElement>(expanded ? ".main-button" : '[title="Snippets"]')!.click()
    await controls.updateComplete
    const menu = controls.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    await menu.updateComplete
    const add = menu.shadowRoot!.querySelector<HTMLButtonElement>('[title="Add snippet"]')!
    execute.mockClear()
    for(const type of ["mouseenter", "mouseleave", "focus", "blur"]) add.dispatchEvent(new Event(type))
    expect(execute.mock.calls.map(([action]) => action)).toEqual([
      {type: "hoverSnippet", hovered: true}, {type: "hoverSnippet", hovered: false},
      {type: "hoverSnippet", hovered: true}, {type: "hoverSnippet", hovered: false},
    ])
    expect(loadAppSettings().userSnippets).toEqual([])
  })

  it.each(["document", "canvas", "slides"] as const)("inserts ribbon %s drops from authenticated snippet messages and ignores invalid requests", async layout => {
    const {editor} = await mountEditor()
    const host = editor as any
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const authenticated = vi.spyOn(host, "isEditorMessage").mockReturnValue(true)
    host.settings = {...host.settings, userSnippets: [{id: "saved", label: "Saved", html: '<p>Saved</p>'}]}
    const position = {anchor: {type: "body", tname: "root"}, layout, x: 200, y: 100}
    const drop = (action: string, target = position) => host.handleEditorMessage(new MessageEvent("message", {
      data: {type: "editor-ribbon-drop", action, position: target},
    }))
    drop("user-snippet:saved")
    await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({type: "insertRibbonDrop", html: '<p>Saved</p>', position}))
    execute.mockClear()
    drop("user-snippet:missing")
    drop("delete")
    if(layout !== "document") drop("user-snippet:saved", {...position, x: Infinity})
    authenticated.mockReturnValue(false)
    drop("user-snippet:saved")
    expect(execute).not.toHaveBeenCalled()
  })

  it("rejects authenticated ribbon drop messages targeting graphics", async () => {
    const {editor}=await mountEditor()
    const host=editor as any
    vi.spyOn(host,"isEditorMessage").mockReturnValue(true)
    const insert=vi.spyOn(host,"insertRibbonDropAction").mockResolvedValue(undefined)
    const position={anchor:{type:"body",tname:"root"},layout:"graphic",x:200,y:100}
    for(const action of ["user-snippet:saved","package:demo","package-member:demo"]) {
      host.handleEditorMessage(new MessageEvent("message",{data:{type:"editor-ribbon-drop",action,position}}))
    }
    expect(insert).not.toHaveBeenCalled()
  })

  it("installs dropped packages and routes dropped package members to the captured position", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.packages = [demoPackage]
    const install = vi.spyOn(host, "setPackageInstalled").mockResolvedValue(demoPackage)
    const insert = vi.spyOn(host, "insertPackageMember").mockResolvedValue(undefined)
    const position = {anchor: {tname: "root"}, layout: "document"}
    await host.insertRibbonDropAction(`package:${demoPackage.name}`, position)
    expect(install).toHaveBeenCalledWith(demoPackage, true)
    expect(insert).toHaveBeenCalledWith(demoPackage.members[0], position)
    await host.insertRibbonDropAction(`package-member:${demoPackage.members[1].id}`, position)
    expect(insert).toHaveBeenLastCalledWith(demoPackage.members[1], position)
  })

  it("fetches dropped package snippets before inserting at the captured position", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const fetch = vi.spyOn(host.packageRegistry, "fetchSnippet").mockResolvedValue('<p>Package snippet</p>')
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const position = {anchor: {tname: "root"}, layout: "slides", x: 100, y: 100}
    await host.insertPackageMember(demoPackage.members[1], position)
    expect(fetch).toHaveBeenCalledWith(demoPackage.members[1], host.documentLanguage)
    expect(execute).toHaveBeenCalledWith({type: "insertRibbonDrop", html: '<p>Package snippet</p>', position})
  })

  it("loads missing snippet dependencies in one reload before inserting at the original drop", async () => {
    const host = new DomEditor() as any
    vi.spyOn(host, "focusEditor").mockImplementation(() => {})
    const extra = {...demoPackage, name: "@webwriter/extra", version: "2.3.0", members: []}
    const installed = {...demoPackage, name: "@webwriter/reuse", version: "1.4.0", members: []}
    const snippet = {...demoPackage.members[1], editingConfig: {dependencies: [installed.name, extra.name]}}
    const pkg = {...demoPackage, members: [snippet], manifest: {
      name: demoPackage.name, version: demoPackage.version,
      optionalDependencies: {[extra.name]: "^2.1.0", [installed.name]: "^1.0.0", "@webwriter/unused": "*"},
    }}
    host.installedPackages = [installed]
    host.packages = [pkg]
    const resolve = vi.spyOn(host.packageRegistry, "getPackageForRange").mockResolvedValue(extra)
    vi.spyOn(host.packageRegistry, "fetchSnippet").mockResolvedValue("<p>Example</p>")
    const execute = vi.spyOn(host, "execute").mockResolvedValue(true)
    let loaded!: () => void
    const barrier = new Promise<void>(done => { loaded = done })
    const reload = vi.spyOn(host, "reloadEditor").mockImplementation(async packages => {
      host.installedPackages = packages
      host.frameRevision++
      await barrier
    })
    const position = {anchor: {tname: "root"}, layout: "document"}
    const insertion = host.insertRibbonDropAction(`package-member:${snippet.id}`, position)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledWith([installed, pkg, extra]))
    expect(execute).not.toHaveBeenCalled()
    expect(resolve).toHaveBeenCalledExactlyOnceWith(extra.name, "^2.1.0")
    loaded()
    await insertion
    expect(execute).toHaveBeenCalledExactlyOnceWith({type: "insertRibbonDrop", html: "<p>Example</p>", position, packageSnippet: true})
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it.each(["mismatch", "unavailable"])("keeps the document intact when a snippet dependency is %s", async failure => {
    const host = new DomEditor() as any
    vi.spyOn(host, "focusEditor").mockImplementation(() => {})
    const name = "@webwriter/extra"
    const snippet = {...demoPackage.members[1], editingConfig: {dependencies: [name]}}
    const pkg = {...demoPackage, members: [snippet], manifest: {
      name: demoPackage.name, version: demoPackage.version, optionalDependencies: {[name]: "^2.0.0"},
    }}
    host.installedPackages = failure === "mismatch" ? [pkg, {...demoPackage, name, members: []}] : [pkg]
    vi.spyOn(host.packageRegistry, "getPackageForRange").mockRejectedValue(new Error("Dependency download failed"))
    vi.spyOn(host.packageRegistry, "fetchSnippet").mockResolvedValue("<p>Example</p>")
    const execute = vi.spyOn(host, "execute").mockResolvedValue(true)
    const reload = vi.spyOn(host, "reloadEditor").mockResolvedValue(undefined)
    await host.installAndInsertPackage(pkg, snippet, {start: {}, end: {}, html: null})
    expect(host.packageError).toContain(failure === "mismatch" ? "Version 1.0.0 is installed" : "Dependency download failed")
    expect(reload).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalled()
  })

  it("renders Packages as ribbon buttons with a prefixed search bar", async () => {
    vi.mocked(WebWriterPackageRegistry.prototype.search).mockResolvedValue([demoPackage])
    const {editor} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    await vi.waitFor(() => expect(ribbon.shadowRoot!.querySelector('ribbon-drawer[label="Packages"] ribbon-button[label="Demo"]')).not.toBeNull())
    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')!
    const search = drawer.querySelector("package-search")!
    const button = drawer.querySelector<RibbonButton>('ribbon-button[label="Demo"]')!
    await Promise.all([search.updateComplete, button.updateComplete])

    expect(drawer).not.toBeNull()
    expect(search.shadowRoot!.querySelector<HTMLInputElement>('input[aria-label="Search widgets"]')?.placeholder).toBe("Search widgets")
    expect(search.shadowRoot!.querySelector(".icon-tabler-search")).not.toBeNull()
    expect(button.shadowRoot!.querySelector('button[aria-label="Show more Demo options"]')).toBeNull()
  })

  it("installs an uninstalled package and inserts its first member only on a later click", async () => {
    vi.mocked(WebWriterPackageRegistry.prototype.search).mockResolvedValue([demoPackage])
    const {editor} = await mountEditor()
    const install = vi.spyOn(editor as any, "setPackageInstalled").mockImplementation(async () => {
      ;(editor as any).installedPackages = [demoPackage]
      return demoPackage
    })
    const insert = vi.spyOn(editor as any, "insertPackageMember").mockResolvedValue(undefined)
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    await vi.waitFor(() => expect(ribbon.shadowRoot!.querySelector('ribbon-drawer[label="Packages"] ribbon-button[label="Demo"]')).not.toBeNull())
    const button = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-drawer[label="Packages"] ribbon-button[label="Demo"]')!
    await button.updateComplete
    button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.click()

    expect(install).toHaveBeenCalledWith(demoPackage, true)
    expect(insert).not.toHaveBeenCalled()
    await editor.updateComplete
    await ribbon.updateComplete
    await button.updateComplete
    button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.click()
    await vi.waitFor(() => expect(insert).toHaveBeenCalledTimes(1))
    expect(install).toHaveBeenCalledTimes(1)
    expect(insert).toHaveBeenCalledWith(demoPackage.members[0])
  })

  it("installs without inserting on the first click and inserts the matched snippet on the next click", async () => {
    vi.mocked(WebWriterPackageRegistry.prototype.search).mockResolvedValue([demoPackage])
    const {editor} = await mountEditor()
    const install = vi.spyOn(editor as any, "setPackageInstalled").mockImplementation(async () => {
      ;(editor as any).installedPackages = [demoPackage]
      return demoPackage
    })
    const insert = vi.spyOn(editor as any, "insertPackageMember").mockResolvedValue(undefined)
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    await vi.waitFor(() => expect(ribbon.shadowRoot!.querySelector('ribbon-drawer[label="Packages"] ribbon-button[label="Demo"]')).not.toBeNull())
    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')!
    const search = drawer.querySelector("package-search")!
    await search.updateComplete
    const input = search.shadowRoot!.querySelector<HTMLInputElement>("input")!
    input.value = "snippet"
    input.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true}))
    await ribbon.updateComplete
    const button = drawer.querySelector<RibbonButton>('ribbon-button[label="Demo Snippet"]')!
    await button.updateComplete
    button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.click()

    await vi.waitFor(() => expect(install).toHaveBeenCalled())
    expect(install).toHaveBeenCalledWith(demoPackage, true)
    expect(insert).not.toHaveBeenCalled()
    await editor.updateComplete
    await ribbon.updateComplete
    await button.updateComplete
    button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.click()
    await vi.waitFor(() => expect(insert).toHaveBeenCalledWith(demoPackage.members[1]))
    expect(install).toHaveBeenCalledTimes(1)
  })

  it("cancels an installation by clicking its loading button before metadata resolves", async () => {
    vi.mocked(WebWriterPackageRegistry.prototype.search).mockResolvedValue([demoPackage])
    const {editor} = await mountEditor()
    const host = editor as any
    let resolvePackage!: (pkg: WebWriterPackage) => void
    vi.spyOn(host.packageRegistry, "getPackage").mockImplementation(() => new Promise(resolve => {resolvePackage = resolve}))
    const reload = vi.spyOn(host, "reloadEditor").mockResolvedValue(undefined)
    const insert = vi.spyOn(host, "insertPackageMember").mockResolvedValue(undefined)
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    await vi.waitFor(() => expect(ribbon.shadowRoot!.querySelector('ribbon-button[label="Demo"]')).not.toBeNull())
    const button = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Demo"]')!
    await button.updateComplete
    button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.click()
    await editor.updateComplete
    await ribbon.updateComplete
    await button.updateComplete
    expect(button.loading).toBe(true)
    expect(button.disabled).toBe(false)
    button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.click()
    await vi.waitFor(() => expect(host.busyPackageNames).toEqual([]))
    resolvePackage(demoPackage)
    await Promise.resolve()
    expect(reload).not.toHaveBeenCalled()
    expect(insert).not.toHaveBeenCalled()
    expect(host.installedPackages).toEqual([])
    expect(host.packageInstallations.size).toBe(0)
    expect(host.packageError).toBe("")
  })

  it.each([false, true])("removes an installation cancelled while its frame loads (load fails: %s)", async fails => {
    const {editor} = await mountEditor()
    const host = editor as any
    const other = {...demoPackage, name: "@webwriter/other"}
    host.installedPackages = [other]
    vi.spyOn(host.packageRegistry, "getPackage").mockResolvedValue(demoPackage)
    let finishLoading!: () => void
    const reload = vi.spyOn(host, "reloadEditor").mockImplementationOnce(async (packages: any) => {
      host.installedPackages = packages
      await new Promise<void>(resolve => {finishLoading = resolve})
      if(fails) throw new Error("Widget load failed")
    }).mockImplementation(async (packages: any) => {host.installedPackages = packages})
    const installing = host.setPackageInstalled(demoPackage, true)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    await host.setPackageInstalled(demoPackage, false)
    finishLoading()
    expect(await installing).toBeUndefined()
    expect(reload).toHaveBeenLastCalledWith([other])
    expect(host.installedPackages).toEqual([other])
    expect(host.busyPackageNames).toEqual([])
    expect(host.packageInstallations.size).toBe(0)
    expect(host.packageError).toBe("")
  })

  it("removes an installed package from a management-mode package action", async () => {
    const {editor} = await mountEditor()
    Object.defineProperty(editor, "installedPackages", {
      value: [demoPackage],
      writable: true,
      configurable: true,
    })
    const setInstalled = vi.spyOn(editor as any, "setPackageInstalled").mockResolvedValue(undefined)
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    ribbon.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label: "package-toggle:@webwriter/demo", keepDrawerOpen: true},
      bubbles: true,
      composed: true,
    }))

    expect(setInstalled).toHaveBeenCalledWith(demoPackage, false)
  })

  it("disables unavailable history actions and executes enabled undo and redo controls", async () => {
    const {editor, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    const historyButtons = Array.from(ribbon.shadowRoot!.querySelectorAll<HTMLButtonElement>(".history-button"))

    expect(historyButtons.map(button => button.getAttribute("aria-label"))).toEqual(["Undo", "Redo"])
    expect(historyButtons[0].querySelector(".icon-tabler-arrow-back-up")).not.toBeNull()
    expect(historyButtons[1].querySelector(".icon-tabler-arrow-forward-up")).not.toBeNull()
    expect(historyButtons[1].parentElement?.nextElementSibling?.getAttribute("aria-label")).toBe("Preview")

    expect(historyButtons.map(button => button.disabled)).toEqual([true, true])
    historyButtons.forEach(button => button.click())
    expect(execute).not.toHaveBeenCalled()

    const publish = async (canUndo: boolean, canRedo: boolean) => {
      window.dispatchEvent(new MessageEvent("message", {
        data: {type: undoStateChangeEvent, detail: {canUndo, canRedo}, bridgeNonce: (editor as any).bridgeNonce},
        source: editorWindow, origin: window.location.origin,
      }))
      await editor.updateComplete
      await (ribbon as AppRibbon).updateComplete
    }

    await publish(true, false)
    expect(historyButtons.map(button => button.disabled)).toEqual([false, true])

    historyButtons[0].click()
    await publish(false, true)
    expect(historyButtons.map(button => button.disabled)).toEqual([true, false])
    historyButtons[1].click()

    expect(execute).toHaveBeenNthCalledWith(1, {type: "undo"})
    expect(execute).toHaveBeenNthCalledWith(2, {type: "redo"})
    await publish(false, false)
    expect(historyButtons.map(button => button.disabled)).toEqual([true, true])
  })

  it("opens Versions only from the Review footer and hides it on close or leaving Review", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(emptyVersionHistoryState())
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.selectTool("Review")
    await editor.updateComplete
    await toolbox.updateComplete
    const panel = editor.shadowRoot!.querySelector<HTMLElement>(".bottom-detail-panel")!
    expect(panel.inert).toBe(true)
    expect(execute).not.toHaveBeenCalledWith({type: "getVersionHistory"})
    toolbox.shadowRoot!.querySelector<HTMLButtonElement>(".versions-console-toggle")!.click()
    await editor.updateComplete
    await toolbox.updateComplete
    expect(panel.inert).toBe(false)
    expect(editor.shadowRoot!.querySelector("bottom-detail-panel")!.mode).toBe("versions")
    expect(execute).toHaveBeenCalledWith({type: "getVersionHistory"})
    expect(toolbox.versionsOpen).toBe(true)
    const detailPanel = editor.shadowRoot!.querySelector("bottom-detail-panel")!
    await detailPanel.updateComplete
    detailPanel.shadowRoot!.querySelector<HTMLButtonElement>('header [aria-label="Close versions"]')!.click()
    await editor.updateComplete
    expect(panel.inert).toBe(true)
    await toolbox.updateComplete
    const versions = toolbox.shadowRoot!.querySelector<HTMLButtonElement>(".versions-console-toggle")!
    expect(toolbox.shadowRoot!.activeElement).toBe(versions)
    versions.click()
    await editor.updateComplete
    toolbox.selectTool("Edit")
    await editor.updateComplete
    expect(panel.inert).toBe(true)
    expect(editor.shadowRoot!.querySelector("bottom-detail-panel")!.mode).toBeNull()
  })

  it("switches between Checks & Tests and Versions in the Review footer", async () => {
    const {editor} = await mountEditor()
    const clear = vi.spyOn(editor as any, "clearHistoryPreview").mockResolvedValue(undefined)
    vi.spyOn(editor, "execute").mockResolvedValue(emptyVersionHistoryState())
    const toolbox = editor.shadowRoot!.querySelector("dom-editor-toolbox")!
    toolbox.selectTool("Review")
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector('[aria-label="Checks & Tests"]')).toBeNull()
    Object.assign(editor, {localPackages: [demoPackage]})
    await editor.updateComplete
    await toolbox.updateComplete
    const checks = toolbox.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Checks & Tests"]')!
    const versions = toolbox.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Versions"]')!
    checks.click()
    await editor.updateComplete
    await toolbox.updateComplete
    const panel = editor.shadowRoot!.querySelector("bottom-detail-panel")!
    expect(panel.mode).toBe("checks")
    expect(checks.getAttribute("aria-pressed")).toBe("true")
    versions.click()
    await editor.updateComplete
    expect(panel.mode).toBe("versions")
    checks.click()
    await editor.updateComplete
    await panel.updateComplete
    expect(panel.mode).toBe("checks")
    expect(clear).toHaveBeenCalledOnce()
    expect(panel.shadowRoot!.querySelector(".test-content")).not.toBeNull()
    panel.shadowRoot!.querySelector<HTMLButtonElement>('header [aria-label="Close checks and tests"]')!.click()
    await editor.updateComplete
    await toolbox.updateComplete
    expect(panel.mode).toBeNull()
    expect(toolbox.shadowRoot!.activeElement).toBe(checks)
    checks.click()
    await editor.updateComplete
    expect(panel.mode).toBe("checks")
    Object.assign(editor, {localPackages: []})
    await editor.updateComplete
    await toolbox.updateComplete
    expect(panel.mode).toBeNull()
    expect(toolbox.shadowRoot!.querySelector('[aria-label="Checks & Tests"]')).toBeNull()
    expect(versions.isConnected).toBe(true)
  })

  it("lists newest versions first and routes preview and restore for both tiers", async () => {
    const {editor} = await mountEditor(editor => Object.assign(editor, {undoState: {canUndo: true, canRedo: false}}))
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {})
    const user = {clientId: 7, name: "Ada Lovelace", initials: "AL", color: "#e11d48"}
    const peer = {clientId: 8, name: "Grace Hopper", initials: "GH", color: "#2563eb"}
    const checkpoint = (id: string, timestamp: number) => ({id, timestamp, label: "Edited by Ada Lovelace",
      user, changes: {added: 1, removed: 2, modified: 3}, commentCount: 0})
    const initial = {...checkpoint("initial", 0), label: "Document created", changes: {added: 0, removed: 0, modified: 0}}
    const saved = {...checkpoint("saved", 2), label: "Saved version", checkpointIds: ["second", "first", "initial"],
      isUnsaved: false, isCurrent: false}
    const unsaved = {...checkpoint("unsaved", 3), label: "Unsaved changes", checkpointIds: ["third"],
      isUnsaved: true, isCurrent: true}
    const state: VersionHistoryState = {
      versions: [unsaved, saved],
      checkpoints: [checkpoint("third", 3), {...checkpoint("second", 2), user: peer, label: "Edited by Grace Hopper"},
        checkpoint("first", 1), initial],
      comments: [], preview: null, currentCheckpointId: "third", currentUserId: 7,
    }
    const execute = vi.spyOn(editor, "execute").mockImplementation(async action => {
      if(action.type === "previewVersionCheckpoint") return {...state,
        preview: {checkpointId: action.checkpointId, added: 1, removed: 2, modified: 3, isCurrent: action.checkpointId === "unsaved"}}
      return state
    })
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.selectTool("Review")
    await toolbox.updateComplete
    toolbox.shadowRoot!.querySelector<HTMLButtonElement>('.versions-console-toggle')!.click()
    await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({type: "getVersionHistory"}))
    await editor.updateComplete
    const console = editor.shadowRoot!.querySelector("bottom-detail-panel")!
    await console.updateComplete
    expect(console.mode).toBe("versions")
    expect(toolbox.shadowRoot!.querySelector('.history-timeline')).toBeNull()
    const cards = Array.from(console.shadowRoot!.querySelectorAll<HTMLElement>(".history-version-card"))
    expect(cards.map(card => card.dataset.checkpointId)).toEqual(["unsaved", "saved"])
    expect(cards[0].querySelector(".history-checkpoint-label")?.textContent).toBe("Unsaved changes")
    expect(cards[1].querySelector(".history-checkpoint-meta")?.textContent).toBe("By you")
    expect(cards[1].querySelector(".history-change-count")?.textContent?.trim()).toBe(String(saved.changes.added + saved.changes.removed + saved.changes.modified))
    expect(console.shadowRoot!.querySelector("details")).toBeNull()
    console.shadowRoot!.querySelector<HTMLButtonElement>('.version-sidebar .history-checkpoint[data-checkpoint-id="saved"]')!.click()
    await console.updateComplete
    expect(Array.from(console.shadowRoot!.querySelectorAll<HTMLElement>(".history-change-card"))
      .map(card => card.dataset.checkpointId)).toEqual(["second", "first"])
    expect(console.shadowRoot!.querySelector('.history-change-card[data-checkpoint-id="second"] .history-checkpoint-meta')?.textContent)
      .toBe("By Grace Hopper")

    for(const id of ["saved", "first", "unsaved"]) {
      console.shadowRoot!.querySelector<HTMLButtonElement>(`.history-checkpoint[data-checkpoint-id="${id}"]`)!.click()
      await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({type: "previewVersionCheckpoint", checkpointId: id}))
      await vi.waitFor(() => expect(ribbon.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Undo"]')!.disabled).toBe(true))
      await toolbox.updateComplete
      expect(console.shadowRoot!.querySelector(".version-sidebar")).not.toBeNull()
    }
    console.shadowRoot!.querySelector<HTMLButtonElement>('.version-sidebar .history-checkpoint[data-checkpoint-id="saved"]')!.click()
    await console.updateComplete
    for(const id of ["saved", "first"]) {
      await vi.waitFor(() => expect(console.shadowRoot!.querySelector<HTMLButtonElement>(`.history-card-restore-button[data-checkpoint-id="${id}"]`)!.disabled).toBe(false))
      console.shadowRoot!.querySelector<HTMLButtonElement>(`.history-card-restore-button[data-checkpoint-id="${id}"]`)!.click()
      await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({type: "revertVersionCheckpoint", checkpointId: id}))
      await toolbox.updateComplete
    }
    await vi.waitFor(() => expect(console.shadowRoot!.querySelector<HTMLButtonElement>('.history-checkpoint[data-checkpoint-id="saved"]')!.disabled).toBe(false))
    console.shadowRoot!.querySelector<HTMLButtonElement>('.history-checkpoint[data-checkpoint-id="saved"]')!.click()
    await vi.waitFor(() => expect(toolbox.historyState.preview).not.toBeNull())
    await toolbox.updateComplete
    console.shadowRoot!.querySelector<HTMLButtonElement>(".history-preview-clear")!.click()
    await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({type: "clearVersionPreview"}))
    await vi.waitFor(() => expect(ribbon.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Undo"]')!.disabled).toBe(false))

    console.historyState = {...state, versions: [{...saved, id: "newest", timestamp: unsaved.timestamp + 1, checkpointIds: []}, ...state.versions]}
    await console.updateComplete
    expect(console.shadowRoot!.querySelector<HTMLElement>(".history-version-card")!.dataset.checkpointId).toBe("newest")
    expect(console.shadowRoot!.querySelector(".version-sidebar")).not.toBeNull()
  })

  it("routes Website zoom to the selected iframe type inside a figure", async () => {
    const {editor, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    const selectionType = {localName: "iframe", namespaceURI: "http://www.w3.org/1999/xhtml"}
    const figure = {...selectionType, localName: "figure", name: "Figure", path: [0], attributes: {}}
    const website = {...selectionType, name: "Website", path: [0, 0], attributes: {style: "zoom: 80%"}}
    window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: {type: selectionChangeEvent, detail: {
      path: [{path: [], name: "Document"}, figure], nodeSelected: true, element: figure,
      media: {type: "iframe", attributes: website.attributes},
      selectedElementTypes: [{
        element: website, count: 1, styleProperties: ["zoom"], configuredWidgetOptions: [],
        style: {target: selectionType, inline: {zoom: {value: "80%", priority: ""}}, computed: {},
          context: {display: "block", parentDisplay: "block"}},
      }],
    }}}))
    await editor.updateComplete
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    const drawer = toolbox.shadowRoot!.querySelector<RibbonDrawer>('[data-specialized="iframe"]')!
    const styles = drawer.querySelector("element-style-editor")!
    await styles.updateComplete
    const zoom = styles.shadowRoot!.querySelector<import("./style-combobox").StyleCombobox>('[data-property="zoom"] style-combobox')!
    expect(zoom.value).toBe("80%")
    expect(zoom.options.map(option => option.value)).toContain("75%")
    const change = (value: string) => zoom.dispatchEvent(new CustomEvent("combobox-change", {
      detail: {value}, bubbles: true, composed: true,
    }))
    change("75%")
    expect(execute).toHaveBeenCalledWith({type: "setSelectedElementStyles", selectionType, styles: {zoom: {value: "75%", priority: ""}}})
    change("")
    expect(execute).toHaveBeenCalledWith({type: "setSelectedElementStyles", selectionType, styles: {zoom: null}})
  })

  it("shows and changes alignment separately for selected header and data cells in Edit", async () => {
    const {editor, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    const namespaceURI = "http://www.w3.org/1999/xhtml"
    const cellGroup = (localName: string, name: string, column: number, horizontal: string, vertical: string) => ({
      element: {localName, namespaceURI, name, path: [0, 0, 0, column], attributes: {}},
      count: 1, styleProperties: ["text-align", "vertical-align"], configuredWidgetOptions: [],
      style: {target: {localName, namespaceURI}, inline: {
        "text-align": {value: horizontal, priority: ""},
        "vertical-align": {value: vertical, priority: ""},
      }, computed: {}, context: {display: "table-cell", parentDisplay: "table-row"}},
    })
    const heading = cellGroup("th", "Header cell", 0, "center", "top")
    const data = cellGroup("td", "Data cell", 1, "left", "bottom")
    window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: {type: selectionChangeEvent, detail: {
      path: [{path: [], name: "Document"}, data.element], nodeSelected: true, element: data.element,
      selectedElementTypes: [heading, data],
    }}}))
    await editor.updateComplete
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    const choices = async (localName: string, property: string) => {
      const control = toolbox.shadowRoot!.querySelector<import("./element-style-editor").ElementStyleEditor>(
        `[data-specialized="${localName}"] element-style-editor`,
      )!
      await control.updateComplete
      return control.shadowRoot!.querySelector(`[data-property="${property}"]`)!
    }
    const headingAlignment = await choices("th", "text-align")
    const dataAlignment = await choices("td", "vertical-align")
    expect(headingAlignment.querySelector('[aria-pressed="true"]')?.getAttribute("aria-label")).toBe("Center")
    expect(dataAlignment.querySelector('[aria-pressed="true"]')?.getAttribute("aria-label")).toBe("Bottom")
    headingAlignment.querySelector<HTMLButtonElement>('[aria-label="Right"]')!.click()
    dataAlignment.querySelector<HTMLButtonElement>('[aria-label="Middle"]')!.click()
    expect(execute).toHaveBeenCalledWith({type: "setSelectedElementStyles", selectionType: {localName: "th", namespaceURI},
      styles: {"text-align": {value: "right", priority: ""}}})
    expect(execute).toHaveBeenCalledWith({type: "setSelectedElementStyles", selectionType: {localName: "td", namespaceURI},
      styles: {"vertical-align": {value: "middle", priority: ""}}})
  })

  it("routes media ribbon commands through the iframe bridge", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const focusEditor = vi.spyOn(editor as unknown as {focusEditor(): void}, "focusEditor")
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    const toolbox = editor.shadowRoot!.querySelector("dom-editor-toolbox")!

    ribbon.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label: "Image"},
      bubbles: true,
      composed: true,
    }))

    expect(execute).toHaveBeenCalledWith({type: "insertElement", tag: "picture"})
    await Promise.resolve()
    focusEditor.mockClear()

    toolbox.dispatchEvent(new CustomEvent("media-type-change", {
      detail: {type: "object"},
      bubbles: true,
      composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({type: "switchWebsiteType", website: "object"})

    toolbox.dispatchEvent(new CustomEvent("media-attribute-change", {
      detail: {type: "object", attribute: "data", value: "https://example.test"},
      bubbles: true,
      composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({
      type: "setMediaAttribute",
      name: "data",
      value: "https://example.test",
    })
    toolbox.dispatchEvent(new CustomEvent("media-resource-action", {
      detail: {type: "video", action: "add", resource: "source"},
      bubbles: true,
      composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({type: "addTimedMediaResource", resource: "source"})

    toolbox.dispatchEvent(new CustomEvent("media-resource-action", {
      detail: {
        type: "video",
        action: "set-attribute",
        resource: "track",
        index: 2,
        expected: {src: "captions.vtt"},
        attribute: "label",
        value: "English",
      },
      bubbles: true,
      composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({
      type: "setTimedMediaResourceAttribute",
      resource: "track",
      index: 2,
      expected: {src: "captions.vtt"},
      name: "label",
      value: "English",
    })

    const file = new File(["sound"], "fallback.ogg", {type: "audio/ogg"})
    toolbox.dispatchEvent(new CustomEvent("media-resource-action", {
      detail: {type: "audio", action: "set-file", resource: "source", index: 1,
        expected: {src: "old.ogg"}, file},
      bubbles: true, composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({type: "setMediaFile", file,
      resource: {index: 1, expected: {src: "old.ogg"}}})

    toolbox.dispatchEvent(new CustomEvent("media-resource-action", {
      detail: {type: "video", action: "capture", resource: "source", index: 1,
        expected: {src: "old.webm"}, mode: "screen-video"},
      bubbles: true, composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({type: "captureTimedMediaResource", index: 1,
      expected: {src: "old.webm"}, mode: "screen-video"})

    toolbox.dispatchEvent(new CustomEvent("media-resource-action", {
      detail: {
        type: "audio",
        action: "set-fallback",
        html: "<p>Download audio</p>",
        expectedHTML: "",
      },
      bubbles: true,
      composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({
      type: "setTimedMediaFallbackHTML",
      html: "<p>Download audio</p>",
      expected: "",
    })
    toolbox.dispatchEvent(new CustomEvent("image-map-action", {
      detail: {type: "img", action: "add-map"},
      bubbles: true,
      composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({type: "addImageMap"})
    toolbox.dispatchEvent(new CustomEvent("image-map-action", {
      detail: {type: "picture", action: "draw", shape: "poly"},
      bubbles: true,
      composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({type: "startImageMapDrawing", shape: "poly"})
    toolbox.dispatchEvent(new CustomEvent("image-map-action", {
      detail: {
        type: "img",
        action: "set-area-attribute",
        path: [1, 0],
        expected: {shape: "rect", coords: "1,2,3,4"},
        attribute: "href",
        value: "library.html",
      },
      bubbles: true,
      composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({
      type: "setImageMapAreaAttribute",
      path: [1, 0],
      expected: {shape: "rect", coords: "1,2,3,4"},
      name: "href",
      value: "library.html",
    })
    toolbox.dispatchEvent(new CustomEvent("image-map-action", {
      detail: {type:"img", action:"set-overlay", path:[1, 0], expected:{shape:"rect"}, part:"border", value:false},
      bubbles:true, composed:true,
    }))
    expect(execute).toHaveBeenCalledWith({type:"setImageMapOverlay", path:[1, 0], expected:{shape:"rect"}, part:"border", value:false})
    await Promise.resolve()
    expect(focusEditor).not.toHaveBeenCalled()
    for(const [label, action] of [
      ["media-to-figure", {type: "wrapMediaInFigure"}],
      ["figure-caption-before", {type: "addFigureCaption", position: "before"}],
      ["figure-caption-after", {type: "addFigureCaption", position: "after"}],
      ["figure-caption-edit", {type: "editFigureCaption"}],
    ] as const) {
      toolbox.dispatchEvent(new CustomEvent("ribbon-button-click", {
        detail: {label},
        bubbles: true,
        composed: true,
      }))
      expect(execute).toHaveBeenCalledWith(action)
    }
  })

  it("routes a dropped media source file through the iframe bridge", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const toolbox = editor.shadowRoot!.querySelector("dom-editor-toolbox")!
    const file = new File(["video"], "movie.mp4", {type: "video/mp4"})
    toolbox.dispatchEvent(new CustomEvent("media-file-drop", {
      detail: {type: "video", file}, bubbles: true, composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({type: "setMediaFile", file, attribute: undefined})
  })

  it.each([
    ["Audio", {type: "insertElement", tag: "audio"}],
    ["Video", {type: "insertElement", tag: "video"}],
    ["element:picture", {type: "insertElement", tag: "picture"}],
    ["element:iframe", {type: "insertElement", tag: "iframe"}],
    ["media-capture:screen-image", {type: "captureMedia", mode: "screen-image"}],
    ["media-file:picture", {type: "insertMedia", media: "picture", selectFile: true}],
    ["selected-media-cover-capture:camera-image", {type: "captureSelectedMedia", mode: "camera-image", attribute: "poster"}],
    ["selected-media-capture:screen-image", {type: "captureSelectedMedia", mode: "screen-image"}],
    ["remove-media-source", {type: "removeMediaSource"}],
  ])("routes %s without reclaiming focus", async (label, action) => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const focusEditor = vi.spyOn(editor as unknown as {focusEditor(): void}, "focusEditor")
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!

    ribbon.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label},
      bubbles: true,
      composed: true,
    }))

    expect(execute).toHaveBeenCalledWith(action)
    await Promise.resolve()
    expect(focusEditor).not.toHaveBeenCalled()
  })

  it.each([
    ["selected-media-file", "audio", undefined, "audio/*"],
    ["selected-media-file", "picture", undefined, "image/*"],
    ["selected-media-file", "iframe", undefined, ".html,.htm,text/html"],
    ["selected-media-cover-file", "video", "poster", "image/*"],
  ] as const)("reopens the host %s picker for %s after cancellation", async (label, type, attribute, accept) => {
    const {editor} = await mountEditor()
    ;(editor as any).mediaSelection = {type, attributes: {}}
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(true)
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {})
    const toolbox = editor.shadowRoot!.querySelector("dom-editor-toolbox")!
    const open = () => toolbox.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label}, bubbles: true, composed: true,
    }))

    open()
    const first = editor.shadowRoot!.querySelector<HTMLInputElement>('input[type="file"]')!
    expect(first.accept).toBe(accept)
    expect(click).toHaveBeenCalledOnce()
    const pickerId = (execute.mock.calls[0][0] as any).pickerId
    expect(execute).toHaveBeenCalledWith({type: "selectMediaFile", attribute, pickerId})
    first.dispatchEvent(new Event("cancel"))
    await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({type: "setMediaFile", file: null, pickerId}))
    expect(first.isConnected).toBe(false)

    open()
    const second = editor.shadowRoot!.querySelector<HTMLInputElement>('input[type="file"]')!
    expect(second).not.toBe(first)
    expect(click).toHaveBeenCalledTimes(2)
    const nextId = (execute.mock.calls[2][0] as any).pickerId
    expect(nextId).not.toBe(pickerId)
    const file = new File(["media"], "media.bin")
    Object.defineProperty(second, "files", {value: [file]})
    second.dispatchEvent(new Event("change"))
    await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({type: "setMediaFile", file, pickerId: nextId}))
    expect(second.isConnected).toBe(false)
    expect(document.body.querySelector('input[type="file"]')).toBeNull()
  })

  it("routes a WebVTT file from the host picker to its track", async () => {
    const {editor} = await mountEditor()
    ;(editor as any).mediaSelection = {type: "video", attributes: {}}
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(true)
    vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {})
    const toolbox = editor.shadowRoot!.querySelector("dom-editor-toolbox")!
    const expected = {src: "captions.vtt", srclang: "en"}
    toolbox.dispatchEvent(new CustomEvent("media-resource-action", {
      detail: {type: "video", action: "pick-file", resource: "track", index: 2, expected}, bubbles: true, composed: true,
    }))
    const picker = editor.shadowRoot!.querySelector<HTMLInputElement>('input[type="file"]')!
    expect(picker.accept).toBe(".vtt,text/vtt")
    const {pickerId} = execute.mock.calls[0][0] as {pickerId: string}
    expect(execute).toHaveBeenCalledWith({type: "selectMediaFile", attribute: undefined,
      resource: {type: "track", index: 2, expected}, pickerId})
    const file = new File(["WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nCaption"], "captions.vtt")
    Object.defineProperty(picker, "files", {value: [file]})
    picker.dispatchEvent(new Event("change"))
    await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({type: "setMediaFile", file, pickerId}))
    expect(picker.isConnected).toBe(false)
  })

  it.each(["disconnect", "reload", "picker failure"])("cleans up a host media picker after %s", async condition => {
    const {editor} = await mountEditor()
    const host = editor as any
    host.mediaSelection = {type: "video", attributes: {}}
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(true)
    const report = vi.spyOn(host, "reportFileError").mockImplementation(() => {})
    vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {
      if(condition === "picker failure") throw new Error("Picker unavailable")
    })
    const picking = host.pickMediaFile()
    const input = editor.shadowRoot!.querySelector<HTMLInputElement>('input[type="file"]')
    if(condition === "disconnect") editor.remove()
    if(condition === "reload") {
      host.frameRevision++
      input!.dispatchEvent(new Event("cancel"))
    }
    await picking
    expect(input?.isConnected ?? false).toBe(false)
    expect(execute).toHaveBeenCalledTimes(condition === "picker failure" ? 2 : 1)
    expect(report).toHaveBeenCalledTimes(condition === "picker failure" ? 1 : 0)
  })

  it.each(["app-ribbon", "dom-editor-toolbox"])("opens graphic imports synchronously from %s and retries after cancellation", async surface => {
    const {editor} = await mountEditor()
    let ready!: (value: boolean) => void
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(true)
      .mockImplementationOnce(() => new Promise(resolve => { ready = resolve }))
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {})
    const focus = vi.spyOn(editor as any, "focusEditor")
    const open = () => editor.shadowRoot!.querySelector(surface)!.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label: "import-graphic"}, bubbles: true, composed: true,
    }))

    open()
    const first = editor.shadowRoot!.querySelector<HTMLInputElement>('input[type="file"]')!
    expect(first.accept).toBe(".svg,image/svg+xml")
    expect(click).toHaveBeenCalledOnce()
    expect(focus).not.toHaveBeenCalled()
    const pickerId = (execute.mock.calls[0][0] as any).pickerId
    expect(execute).toHaveBeenCalledWith({type: "importGraphic", pickerId})
    first.dispatchEvent(new Event("cancel"))
    ready(true)
    await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({type: "setGraphicFile", file: null, pickerId}))
    expect(first.isConnected).toBe(false)

    focus.mockClear()
    open()
    const second = editor.shadowRoot!.querySelector<HTMLInputElement>('input[type="file"]')!
    expect(second).not.toBe(first)
    expect(click).toHaveBeenCalledTimes(2)
    expect(focus).not.toHaveBeenCalled()
    const nextId = (execute.mock.calls[2][0] as any).pickerId
    expect(nextId).not.toBe(pickerId)
    const file = new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], "drawing.svg", {type: "image/svg+xml"})
    Object.defineProperty(second, "files", {value: [file]})
    second.dispatchEvent(new Event("change"))
    await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({type: "setGraphicFile", file, pickerId: nextId}))
    expect(second.isConnected).toBe(false)
  })

  it.each(["disconnect", "reload", "picker failure", "bridge failure"])("cleans up a host graphic picker after %s", async condition => {
    const {editor} = await mountEditor()
    const host = editor as any
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(true)
    if(condition === "bridge failure") execute.mockRejectedValueOnce(new Error("Frame unavailable"))
    const report = vi.spyOn(host, "reportFileError").mockImplementation(() => {})
    vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {
      if(condition === "picker failure") throw new Error("Picker unavailable")
    })
    const picking = host.pickEditorFile({type: "importGraphic"}, ".svg,image/svg+xml")
    const input = editor.shadowRoot!.querySelector<HTMLInputElement>('input[type="file"]')
    if(condition === "disconnect") editor.remove()
    if(condition === "reload") {
      host.frameRevision++
      input!.dispatchEvent(new Event("cancel"))
    }
    await picking
    expect(input?.isConnected ?? false).toBe(false)
    const failed = condition.endsWith("failure")
    expect(execute).toHaveBeenCalledTimes(failed ? 2 : 1)
    expect(report).toHaveBeenCalledTimes(failed ? 1 : 0)
  })

  it.each([
    ["table-header", "toggleTableHeader"],
    ["table-footer", "toggleTableFooter"],
  ])("routes %s through the iframe bridge", async (label, type) => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    editor.shadowRoot!.querySelector("dom-editor-toolbox")!.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label}, bubbles: true, composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({type})
  })

  it.each(["nodeSelected", "capture"] as const)("advertises paragraph toolbox availability for %s bridge selections", async kind => {
    const {editor, editorWindow} = await mountEditor()
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    const detail = {
      path: [{path: [], name: "Document"}, {path: [0], name: "Paragraph"}],
      element: {path: [0], localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml", name: "Paragraph", attributes: {}},
    }
    window.dispatchEvent(new MessageEvent("message", {source: editorWindow,
      data: {type: selectionChangeEvent, detail: {...detail, [kind]: true}},
    }))
    await editor.updateComplete
    await toolbox.updateComplete
    const edit = toolbox.shadowRoot!.querySelector('[data-tool="Edit"]')!
    expect(toolbox.elementSelected).toBe(true)
    expect(edit.getAttribute("aria-label")).toBe("Edit Paragraph")
    expect(edit.closest(".toolbox-tab")!.hasAttribute("data-available")).toBe(true)
    window.dispatchEvent(new MessageEvent("message", {source: editorWindow,
      data: {type: selectionChangeEvent, detail},
    }))
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.elementSelected).toBe(false)
    expect(edit.getAttribute("aria-label")).toBe("Edit")
    expect(edit.closest(".toolbox-tab")!.hasAttribute("data-available")).toBe(false)
  })

  it.each(["nodeSelected", "capture"] as const)("shows a selected widget's pretty name for %s bridge selections", async kind => {
    const {editor, editorWindow} = await mountEditor()
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    window.dispatchEvent(new MessageEvent("message", {source: editorWindow, data: {type: selectionChangeEvent, detail: {
      path: [{path: [], name: "Document"}, {path: [0], name: "Interactive Video", icon: "Packages"}],
      element: {path: [0], localName: "webwriter-interactive-video", namespaceURI: "http://www.w3.org/1999/xhtml", name: "Interactive Video", attributes: {}},
      [kind]: true,
    }}}))
    await editor.updateComplete
    await toolbox.updateComplete
    const edit = toolbox.shadowRoot!.querySelector<HTMLButtonElement>('[data-tool="Edit"]')!
    expect(edit.getAttribute("aria-label")).toBe("Edit Interactive Video")
    expect(edit.closest(".toolbox-tab")!.hasAttribute("data-available")).toBe(true)
    expect(toolbox.activeTool).toBeNull()
  })

  it("loads isolated local widget icons from the host in the breadcrumb and toolbox", async () => {
    const {editor, editorWindow} = await mountEditor()
    const host = editor as any
    const frameOrigin = new URL(host.frameShellURL("editor", 0)).origin
    const iconPath = `${LOCAL_PACKAGE_ROUTE_PREFIX}local-demo/assets/icon.svg?revision=3`
    const frameIcon = frameOrigin + iconPath
    const hostIcon = location.origin + iconPath
    const remoteIcon = `https://cdn.example${iconPath}`
    host.editorOpaque = true
    vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.selectTool("Edit")
    const presentation = {name: "Local Demo", icon: "Packages", iconUrl: frameIcon}
    const identity = {localName: "local-demo", namespaceURI: "http://www.w3.org/1999/xhtml"}
    const element = {...identity, ...presentation, path: [0], attributes: {}}
    const group = {
      element, count: 1, styleProperties: [], configuredWidgetOptions: [],
      style: {target: identity, inline: {}, computed: {}, context: {display: "block", parentDisplay: "block"}},
    }
    window.dispatchEvent(new MessageEvent("message", {source: editorWindow, origin: frameOrigin,
      data: {type: selectionChangeEvent, detail: {
        path: [{path: [], name: "Document"}, {path: [0], ...presentation}], element, nodeSelected: true,
        selectedElementTypes: [group], widgetConversion: {sourceId: "local-demo", targets: [
          {tag: "local-other", ...presentation}, {tag: "remote-demo", ...presentation, iconUrl: remoteIcon},
        ]},
      }},
    }))
    await editor.updateComplete
    await toolbox.updateComplete
    const breadcrumb = editor.shadowRoot!.querySelector("dom-editor-breadcrumb")!
    const drawer = toolbox.shadowRoot!.querySelector<RibbonDrawer>('[data-specialized="local-demo"]')!
    await drawer.updateComplete
    expect(breadcrumb.shadowRoot!.querySelector(".item-icon img")?.getAttribute("src")).toBe(hostIcon)
    expect(drawer.shadowRoot!.querySelector(".pane-icon img")?.getAttribute("src")).toBe(hostIcon)
    expect(toolbox.elementAttributes?.iconUrl).toBe(hostIcon)
    expect(toolbox.widgetConversion?.targets.map(target => target.iconUrl)).toEqual([hostIcon, remoteIcon])
    expect(element.iconUrl).toBe(frameIcon)
  })

  it("binds multi-selection drawers and routes their changes by type through the bridge", async () => {
    const {editor, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.selectTool("Edit")
    const selectionType = {localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml"}
    const group = {
      element: {...selectionType, name: "Paragraph", path: null, attributes: {lang: "en"}}, count: 2,
      style: {target: selectionType, inline: {}, computed: {}, context: {display: "block", parentDisplay: "block"}},
      styleProperties: [], configuredWidgetOptions: [],
    }
    window.dispatchEvent(new MessageEvent("message", {source: editorWindow,
      data: {type: selectionChangeEvent, detail: {path: [{path: [], name: "Document"}], nodeSelected: true, selectedElementTypes: [group]}},
    }))
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.selectedElementTypes).toEqual([group])
    expect(toolbox.documentSelected).toBe(false)
    const drawer = toolbox.shadowRoot!.querySelector<RibbonDrawer>('[data-specialized="p"]')!
    expect(drawer.label).toBe("Paragraph")
    expect(drawer.elementCount).toBe(2)
    drawer.querySelector("element-style-editor")!.dispatchEvent(new CustomEvent("element-style-change", {
      detail: {property: "text-align", mutation: "right"}, bubbles: true, composed: true,
    }))
    drawer.querySelector("element-attribute-editor")!.dispatchEvent(new CustomEvent("element-attribute-change", {
      detail: {...group.element, name: "lang", value: "de"}, bubbles: true, composed: true,
    }))
    toolbox.dispatchEvent(new CustomEvent("widget-option-change", {
      detail: {selectionType: {localName: "course-quiz", namespaceURI: selectionType.namespaceURI}, name: "count", value: 3},
    }))
    toolbox.dispatchEvent(new CustomEvent("layout-action", {detail: {type: "setCaption", position: "above"}}))
    expect(execute).toHaveBeenCalledWith({type: "setCaption", position: "above"})
    toolbox.dispatchEvent(new CustomEvent("layout-action", {detail: {type: "openAttribution"}}))
    expect(execute).toHaveBeenCalledWith({type: "openAttribution"})
    expect(execute).toHaveBeenCalledWith({type: "setStyle", topLevel: true, styles: {"text-align": "right"}})
    expect(execute).toHaveBeenCalledWith({type: "setSelectedElementAttribute", selectionType, name: "lang", value: "de"})
    expect(execute).toHaveBeenCalledWith({type: "setSelectedWidgetOption", selectionType: {localName: "course-quiz", namespaceURI: selectionType.namespaceURI}, name: "count", value: 3})
    toolbox.dispatchEvent(new CustomEvent("widget-action", {
      detail: {selectionType: {localName: "course-quiz", namespaceURI: selectionType.namespaceURI, id: "second"}, name: "reset"},
    }))
    expect(execute).toHaveBeenCalledWith({type: "runSelectedWidgetAction", selectionType: {localName: "course-quiz", namespaceURI: selectionType.namespaceURI, id: "second"}, name: "reset"})
    toolbox.dispatchEvent(new CustomEvent("widget-action", {
      detail: {selectionType: {localName: "course-quiz", namespaceURI: selectionType.namespaceURI, id: "second"}, name: "reset", confirmed: true},
    }))
    expect(execute).toHaveBeenCalledWith({type: "runSelectedWidgetAction", selectionType: {localName: "course-quiz", namespaceURI: selectionType.namespaceURI, id: "second"}, name: "reset", confirmed: true})
    window.dispatchEvent(new MessageEvent("message", {source: editorWindow,
      data: {type: selectionChangeEvent, detail: {path: [{path: [], name: "Document"}]}},
    }))
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.selectedElementTypes).toEqual([])
  })

  it("keeps container drawers available for a text caret after mark-state updates", async () => {
    const {editor, editorWindow} = await mountEditor()
    vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
    toolbox.selectTool("Edit")
    const group = {
      element: {path: [0], localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml", name: "Paragraph", attributes: {}},
      count: 1, styleProperties: [], configuredWidgetOptions: [],
      style: {target: {localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml"}, inline: {}, computed: {}, context: {display: "block", parentDisplay: "block"}},
    }
    window.dispatchEvent(new MessageEvent("message", {source: editorWindow,
      data: {type: selectionChangeEvent, detail: {path: [{path: [], name: "Document"}, {path: [0], name: "Paragraph"}], selectedElementTypes: [group]}},
    }))
    window.dispatchEvent(new MessageEvent("message", {source: editorWindow,
      data: {type: markStateChangeEvent, detail: {canMark: true, marks: [], styles: {}, attributes: {}}},
    }))
    await editor.updateComplete
    await toolbox.updateComplete
    expect(toolbox.canMark).toBe(true)
    expect(toolbox.selectedElementTypes).toEqual([group])
    expect(toolbox.shadowRoot!.querySelector<RibbonDrawer>('[data-specialized="p"]')?.label).toBe("Paragraph")
  })

  it("routes exact element attribute mutations through the iframe bridge", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const toolbox = editor.shadowRoot!.querySelector("dom-editor-toolbox")!

    toolbox.dispatchEvent(new CustomEvent("element-attribute-change", {
      detail: {
        path: [0, 1],
        targetId: "element-captured",
        localName: "blockquote",
        namespaceURI: "http://www.w3.org/1999/xhtml",
        name: "data-source",
        previousName: "cite",
        value: "curriculum",
      },
      bubbles: true,
      composed: true,
    }))

    expect(execute).toHaveBeenCalledWith({
      type: "setElementAttribute",
      path: [0, 1],
      targetId: "element-captured",
      localName: "blockquote",
      namespaceURI: "http://www.w3.org/1999/xhtml",
      name: "data-source",
      previousName: "cite",
      value: "curriculum",
    })
  })

  it("saves graphics through the file picker and falls back to SVG downloads", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue('<svg xmlns="http://www.w3.org/2000/svg"/>')
    const write = vi.fn().mockResolvedValue(undefined)
    const close = vi.fn().mockResolvedValue(undefined)
    const picker = vi.fn().mockResolvedValue({createWritable: async () => ({write, close})})
    const pickerWindow = window as Window & {showSaveFilePicker?: typeof picker}
    const previous = pickerWindow.showSaveFilePicker
    pickerWindow.showSaveFilePicker = picker
    try {
      await (editor as any).saveGraphic()
      expect(picker).toHaveBeenCalledWith(expect.objectContaining({suggestedName: "graphic.svg"}))
      expect(execute).toHaveBeenCalledWith({type: "serializeGraphic"})
      expect(write).toHaveBeenCalledWith(expect.any(Blob))
      expect(close).toHaveBeenCalledOnce()
      pickerWindow.showSaveFilePicker = undefined
      const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
      await (editor as any).saveGraphic()
      expect(click).toHaveBeenCalledOnce()
      expect((click.mock.instances[0] as HTMLAnchorElement).download).toBe("graphic.svg")
      click.mockRestore()
    }
    finally { pickerWindow.showSaveFilePicker = previous }
  })

  it("routes graphic insertion, shape, and parameter commands through the iframe bridge", async () => {
    const {editor, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!

    ribbon.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label: "Graphic"},
      bubbles: true,
      composed: true,
    }))
    ribbon.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label: "insert-graphic-shape:ellipse"},
      bubbles: true,
      composed: true,
    }))
    ribbon.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label: "add-graphic-shape:line"},
      bubbles: true,
      composed: true,
    }))
    ribbon.dispatchEvent(new CustomEvent("graphic-parameter-change", {
      detail: {name: "stroke-width", value: "24"},
      bubbles: true,
      composed: true,
    }))
    ribbon.dispatchEvent(new CustomEvent("graphic-parameter-change", {
      detail: {name: "routing", value: "orthogonal"},
      bubbles: true,
      composed: true,
    }))
    ribbon.dispatchEvent(new CustomEvent("graphic-parameter-change", {
      detail: {name: "label", value: "Milestone"},
      bubbles: true,
      composed: true,
    }))
    ribbon.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label: "toggle-graphic-option:grid"},
      bubbles: true,
      composed: true,
    }))
    ribbon.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label: "arrange-graphic:align-middle"},
      bubbles: true,
      composed: true,
    }))
    ribbon.dispatchEvent(new CustomEvent("graphic-layer-action", {
      detail: {operation: "toggle-lock", index: 2},
      bubbles: true,
      composed: true,
    }))
    ribbon.dispatchEvent(new CustomEvent("graphic-viewport-action", {
      detail: {operation: "set-zoom", zoom: 175},
      bubbles: true,
      composed: true,
    }))
    ribbon.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label: "navigate-graphic:fit-content"},
      bubbles: true,
      composed: true,
    }))

    expect(execute).toHaveBeenNthCalledWith(1, {type: "insertElement", tag: "svg"})
    expect(execute).toHaveBeenNthCalledWith(2, {type: "insertGraphic", shape: "ellipse"})
    expect(execute).toHaveBeenNthCalledWith(3, {type: "addGraphicShape", shape: "line"})
    expect(execute).toHaveBeenNthCalledWith(4, {type: "setGraphicParameter", name: "stroke-width", value: "24"})
    expect(execute).toHaveBeenNthCalledWith(5, {type: "setGraphicParameter", name: "routing", value: "orthogonal"})
    expect(execute).toHaveBeenNthCalledWith(6, {type: "setGraphicParameter", name: "label", value: "Milestone"})
    expect(execute).toHaveBeenNthCalledWith(7, {type: "toggleGraphicOption", name: "grid"})
    expect(execute).toHaveBeenNthCalledWith(8, {type: "arrangeGraphicShapes", operation: "align-middle"})
    expect(execute).toHaveBeenNthCalledWith(9, {type: "manageGraphicLayer", operation: "toggle-lock", index: 2})
    expect(execute).toHaveBeenNthCalledWith(10, {type: "navigateGraphic", operation: "set-zoom", zoom: 175})
    expect(execute).toHaveBeenNthCalledWith(11, {type: "navigateGraphic", operation: "fit-content"})
    ribbon.dispatchEvent(new CustomEvent("graphic-parameter-change", {
      detail: {name: "adjust-radius", value: "30"}, bubbles: true, composed: true,
    }))
    expect(execute).toHaveBeenNthCalledWith(12, {type: "setGraphicParameter", name: "adjust-radius", value: "30"})
    for(const [name, value] of [["start-ending", "diamond"], ["end-ending", "bar"], ["start-ending-size", "12.5"], ["end-ending-size", "16"]]) {
      ribbon.dispatchEvent(new CustomEvent("graphic-parameter-change", {
        detail: {name, value}, bubbles: true, composed: true,
      }))
      expect(execute).toHaveBeenLastCalledWith({type: "setGraphicParameter", name, value})
    }

    window.dispatchEvent(new MessageEvent("message", {
      data: {
        type: selectionChangeEvent,
        bridgeNonce: (editor as any).bridgeNonce,
        detail: {
          path: [{path: [], name: "Document"}, {path: [0], name: "Graphic"}],
          nodeSelected: true,
          capture: true,
          graphic: {
            active: true,
            capture: true,
            selectionCount: 1,
            shape: "connector",
            parameters: {"stroke-width": "24", routing: "orthogonal"},
            options: {grid: false, snap: true, guides: true},
            layers: [{
              index: 0,
              label: "Connector 1",
              type: "connector",
              selected: true,
              primary: true,
              visible: true,
              locked: false,
            }],
            viewport: {zoom: 175},
          },
        },
      },
      source: editorWindow,
    }))
    await editor.updateComplete

    expect(ribbon.graphic).toEqual({
      active: true,
      capture: true,
      selectionCount: 1,
      shape: "connector",
      parameters: {"stroke-width": "24", routing: "orthogonal"},
      options: {grid: false, snap: true, guides: true},
      layers: [{
        index: 0,
        label: "Connector 1",
        type: "connector",
        selected: true,
        primary: true,
        visible: true,
        locked: false,
      }],
      viewport: {zoom: 175},
    })
  })

  it("routes graphic alternative text through the iframe bridge", async () => {
    const {editor} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const toolbox = editor.shadowRoot!.querySelector("dom-editor-toolbox")!
    toolbox.dispatchEvent(new CustomEvent("graphic-alternative-text-change", {
      detail: {value: "A map"}, bubbles: true, composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({type: "setGraphicAlternativeText", value: "A map"})
    toolbox.dispatchEvent(new CustomEvent("graphic-alternative-text-change", {
      detail: {value: null}, bubbles: true, composed: true,
    }))
    expect(execute).toHaveBeenCalledWith({type: "setGraphicAlternativeText", value: null})
  })

  it("replaces the collaboration icon with up to two initials avatars", async () => {
    const {editor, editorWindow} = await mountEditor()

    window.dispatchEvent(new MessageEvent("message", {
      data: {
        type: presenceChangeEvent,
        detail: {
          users: [
            {clientId: 1, name: "Ada Lovelace", initials: "AL", color: "#e11d48"},
            {clientId: 2, name: "Grace Hopper", initials: "GH", color: "#2563eb"},
            {clientId: 3, name: "Lin", initials: "LI", color: "#059669"},
          ],
        },
      },
      source: editorWindow,
    }))
    await editor.updateComplete

    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    await ribbon.updateComplete
    const users = ribbon.shadowRoot!.querySelector<HTMLElement>(".presence-users")!
    const circles = Array.from(users.querySelectorAll<HTMLElement>(".presence-user"))

    expect(circles).toHaveLength(2)
    expect(circles.map(circle => circle.textContent)).toEqual(["AL", "GH"])
    expect(circles.map(circle => circle.style.getPropertyValue("--presence-color"))).toEqual([
      "#e11d48",
      "#2563eb",
    ])
    expect(users.querySelector(".presence-more")).toBeNull()
    expect(users.parentElement?.getAttribute("label")).toBe("Collaboration")
    expect(users.getAttribute("slot")).toBe("icon")
  })

  it("does not render again for a mark or presence state that repeats, and still reports it", async () => {
    const {editor, editorWindow} = await mountEditor()
    const host = editor as any
    const send = (type: string, detail: unknown) => window.dispatchEvent(new MessageEvent("message", {data: {type, detail}, source: editorWindow}))
    const marks = (text: string) => ({
      canMark: true, marks: ["b", "ruby"], allowedMarks: ["b", "i", "ruby"], styles: {color: "red"}, attributes: {a: {href: "https://example.com/"}},
      link: {active: true, identity: "link", href: "https://example.com/", attributes: {}, text, targets: []},
      attachment: {identity: "file", media: [{id: "media", label: "Media"}]},
      ruby: {active: true, canCreate: false, base: "base", annotations: [{index: 1, text: "rt", hasMarkup: false}], fallbacks: []},
    })
    const users = (name: string) => ({users: [{clientId: 1, name, initials: "AL", color: "#e11d48"}], connectionStatus: "connected"})
    const state = () => [host.marks, host.allowedMarks, host.markStyles, host.markAttributes, host.linkSelection, host.attachmentSelection, host.ruby, host.presenceUsers]
    const reported = vi.fn()
    editor.addEventListener(markStateChangeEvent, reported)
    send(markStateChangeEvent, marks("Link"))
    send(presenceChangeEvent, users("Ada Lovelace"))
    while(host.isUpdatePending) await editor.updateComplete
    const before = state()
    expect(before).toEqual([["b", "ruby"], ["b", "i", "ruby"], {color: "red"}, {a: {href: "https://example.com/"}},
      expect.objectContaining({text: "Link"}), expect.objectContaining({identity: "file"}), expect.objectContaining({base: "base"}),
      [expect.objectContaining({name: "Ada Lovelace"})]])

    send(markStateChangeEvent, marks("Link"))
    send(presenceChangeEvent, users("Ada Lovelace"))
    state().forEach((value, index) => expect(value).toBe(before[index]))
    expect(host.isUpdatePending).toBe(false)
    expect(reported).toHaveBeenCalledTimes(2)

    send(markStateChangeEvent, {...marks("Changed"), styles: {color: "blue"}})
    send(presenceChangeEvent, users("Ada King"))
    expect(host.isUpdatePending).toBe(true)
    expect(host.marks).toBe(before[0])
    expect(host.markStyles).toEqual({color: "blue"})
    expect(host.linkSelection.text).toBe("Changed")
    expect(host.attachmentSelection).toBe(before[5])
    expect(host.presenceUsers).toEqual([expect.objectContaining({name: "Ada King"})])
  })

  it("keeps at most two collaboration avatars when four peers are connected", async () => {
    const {editor, editorWindow} = await mountEditor()

    window.dispatchEvent(new MessageEvent("message", {
      data: {
        type: presenceChangeEvent,
        detail: {
          users: [1, 2, 3, 4].map(clientId => ({
            clientId,
            name: `User ${clientId}`,
            initials: `U${clientId}`,
            color: "#2563eb",
          })),
        },
      },
      source: editorWindow,
    }))
    await editor.updateComplete

    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    await ribbon.updateComplete
    const users = ribbon.shadowRoot!.querySelector<HTMLElement>(".presence-users")!
    expect(users.querySelectorAll(".presence-user")).toHaveLength(2)
    expect(users.querySelector(".presence-more")).toBeNull()
    expect(users.dataset.userCount).toBe("4")
  })

  it("renders the preview control after redo with the circular play icon", async () => {
    const {editor} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    const previewButton = ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!

    expect(previewButton.getAttribute("aria-label")).toBe("Preview")
    expect(previewButton.previousElementSibling?.querySelector('[aria-label="Redo"]')).not.toBeNull()
    expect(previewButton.nextElementSibling).toBeNull()
    expect(previewButton.querySelector(".preview-icon")).not.toBeNull()
    expect(previewButton.querySelector(".icon-tabler-player-play")).not.toBeNull()
    expect(getComputedStyle(previewButton.querySelector(".preview-icon")!).borderRadius).toBe("50%")
  })

  it("starts a live preview session and restores the editor selection when it stops", async () => {
    const {editor} = await mountEditor()
    const editorFrame = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.editor-frame")!
    const editorDocument = editorFrame.contentDocument!
    editorDocument.body.innerHTML = '<p contenteditable="true" class="◆element-selected">Original</p>'
    editorDocument.body.setAttribute("contenteditable", "true")
    editorDocument.designMode = "on"
    const text = editorDocument.querySelector("p")!.firstChild!
    editorDocument.getSelection()!.setBaseAndExtent(text, 1, text, 4)

    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    const previewButton = ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!
    previewButton.click()
    await editor.updateComplete
    await ribbon.updateComplete

    const previewFrame = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.preview-frame")!
    expect(previewFrame).not.toBe(editorFrame)
    expect(editorFrame.hidden).toBe(true)
    expect(getComputedStyle(previewFrame.parentElement!).paddingBlockStart).toBe("1px")
    expect(previewFrame.contentDocument!.body.getAttribute("contenteditable")).toBe("true")
    expect(previewFrame.contentDocument!.querySelector("p[contenteditable='true']")).not.toBeNull()
    expect(previewFrame.contentDocument!.designMode).not.toBe("on")
    expect(ribbon.shadowRoot!.querySelectorAll("ribbon-tab")).toHaveLength(1)
    expect(ribbon.shadowRoot!.querySelectorAll(".history-button")).toHaveLength(0)
    expect((ribbon as AppRibbon).expanded).toBe(true)
    const brand = ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".brand")!
    expect(brand.disabled).toBe(false)
    expect(brand.getAttribute("aria-label")).toBe("Return to editing")
    expect(ribbon.previewActive).toBe(true)
    expect(ribbon.expanded).toBe(true)
    expect(ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!.getAttribute("aria-label"))
      .toBe("Exit preview")
    expect(ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!.getAttribute("aria-pressed"))
      .toBe("true")
    const ribbonContent = ribbon.shadowRoot!.querySelector<HTMLElement>(".ribbon-content")!
    expect(getComputedStyle(ribbonContent).borderTopColor).toBe("transparent")
    expect(getComputedStyle(ribbonContent).backgroundImage).toContain("linear-gradient")
    expect(getComputedStyle(ribbonContent).backgroundSize).toContain("+ 1px")
    expect(previewButton.querySelector(".preview-label")).toBeNull()
    expect(ribbon.shadowRoot!.querySelector('ribbon-drawer[label="Sharing"]')).not.toBeNull()
    expect(ribbon.shadowRoot!.querySelector('ribbon-drawer[label="Learners"]')).not.toBeNull()
    expect(editor.shadowRoot!.querySelector("live-session-controls")).not.toBeNull()
    expect(editor.shadowRoot!.querySelector("live-session-overlay")).toBeNull()
    expect(editor.shadowRoot!.querySelector("dom-editor-breadcrumb")).toBeNull()

    previewFrame.contentDocument!.body.textContent = "Preview changes are discarded"
    previewButton.click()
    await editor.updateComplete
    await ribbon.updateComplete

    expect(editor.shadowRoot!.querySelector("iframe.preview-frame")).toBeNull()
    expect(editorFrame.hidden).toBe(false)
    expect(editorFrame.contentDocument!.body.innerHTML).toContain("Original")
    expect(editorFrame.contentDocument!.body.getAttribute("contenteditable")).toBe("true")
    expect(editorFrame.contentDocument!.designMode).toBe("on")
    const restored = editorFrame.contentDocument!.getSelection()!
    expect(restored.anchorNode).toBe(text)
    expect(restored.anchorOffset).toBe(1)
    expect(restored.focusNode).toBe(text)
    expect(restored.focusOffset).toBe(4)
  })

  it("returns to editing from the app button during a preview transition", async () => {
    const {editor, iframe} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!.click()
    await editor.updateComplete
    await ribbon.updateComplete

    const brand = ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".brand")!
    expect(ribbon.previewActive).toBe(true)
    expect(ribbon.hasAttribute("preview-transition")).toBe(true)
    expect(brand.disabled).toBe(false)
    brand.click()
    await editor.updateComplete
    await ribbon.updateComplete

    expect(ribbon.previewActive).toBe(false)
    expect(ribbon.expanded).toBe(true)
    expect(iframe.hidden).toBe(false)
    expect(editor.shadowRoot!.querySelector("iframe.preview-frame")).toBeNull()
  })

  it.each(["finished", "cancelled"])("loads preview after the ribbon expansion has %s", async outcome => {
    const {editor, iframe} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    ribbon.expanded = false
    await ribbon.updateComplete
    let finishHeight!: () => void
    let settleMaxHeight!: () => void
    const height = new Promise<void>(resolve => { finishHeight = resolve })
    const maxHeight = new Promise<void>((resolve, reject) => {
      settleMaxHeight = outcome === "finished" ? resolve : () => reject(new DOMException("Cancelled", "AbortError"))
    })
    ribbon.getAnimations = vi.fn(() => [{finished: height}, {finished: maxHeight}] as unknown as Animation[])
    const document = iframe.contentDocument!
    const srcdoc = iframe.srcdoc

    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!.click()
    await editor.updateComplete
    await ribbon.updateComplete
    expect(ribbon.expanded).toBe(true)
    expect(editor.shadowRoot!.querySelector("iframe.preview-frame")).toBeNull()
    expect(iframe.hidden).toBe(false)
    expect(iframe.inert).toBe(true)
    expect(editor.shadowRoot!.querySelector(".document-stage")!.getAttribute("aria-busy")).toBe("true")

    finishHeight()
    await Promise.resolve()
    expect(editor.shadowRoot!.querySelector("iframe.preview-frame")).toBeNull()
    settleMaxHeight()
    await vi.waitFor(() => expect(editor.shadowRoot!.querySelector("iframe.preview-frame")).not.toBeNull())
    expect(iframe.hidden).toBe(true)
    expect(iframe.contentDocument).toBe(document)
    expect(iframe.srcdoc).toBe(srcdoc)
    expect(editor.shadowRoot!.querySelector(".document-stage")!.getAttribute("aria-busy")).toBe("false")
  })

  it("does not let an obsolete expansion load a stopped or restarted preview", async () => {
    const {editor, iframe} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    ribbon.expanded = false
    await ribbon.updateComplete
    let finishFirst!: () => void
    let finishSecond!: () => void
    const first = new Promise<void>(resolve => { finishFirst = resolve })
    const second = new Promise<void>(resolve => { finishSecond = resolve })
    ribbon.getAnimations = () => [{finished: first}] as unknown as Animation[]
    const toggle = async () => {
      ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!.click()
      await editor.updateComplete
      await ribbon.updateComplete
    }
    await toggle()
    await toggle()
    expect(iframe.hidden).toBe(false)
    expect(iframe.inert).toBe(false)
    expect(ribbon.expanded).toBe(false)
    expect(editor.shadowRoot!.querySelector("iframe.preview-frame")).toBeNull()

    ribbon.getAnimations = () => [{finished: second}] as unknown as Animation[]
    await toggle()
    finishFirst()
    await new Promise(resolve => setTimeout(resolve, 0))
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector("iframe.preview-frame")).toBeNull()
    finishSecond()
    await vi.waitFor(() => expect(editor.shadowRoot!.querySelector("iframe.preview-frame")).not.toBeNull())
  })

  it("loads preview without a delay when expansion has no animations", async () => {
    const {editor} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    ribbon.expanded = false
    await ribbon.updateComplete
    ribbon.getAnimations = () => []
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!.click()
    await vi.waitFor(() => expect(editor.shadowRoot!.querySelector("iframe.preview-frame")).not.toBeNull())
  })

  it("discards a pending preview when the editor is disconnected and reconnected", async () => {
    const {editor} = await mountEditor()
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    ribbon.expanded = false
    await ribbon.updateComplete
    let finish!: () => void
    const finished = new Promise<void>(resolve => { finish = resolve })
    ribbon.getAnimations = () => [{finished}] as unknown as Animation[]
    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!.click()
    await editor.updateComplete
    await ribbon.updateComplete
    editor.remove()
    Object.assign(editor, {frameStarted: true})
    document.body.append(editor)
    finish()
    await new Promise(resolve => setTimeout(resolve, 0))
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector("iframe.preview-frame")).toBeNull()
    expect(editor.shadowRoot!.querySelector(".document-stage")!.getAttribute("aria-busy")).toBe("false")
  })

  it("cancels media capture before hiding the editor frame for preview", async () => {
    const {editor, iframe} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const audio = iframe.contentDocument!.createElement("audio")
    const video = iframe.contentDocument!.createElement("video")
    audio.setAttribute("autoplay", "")
    iframe.contentDocument!.body.append(audio, video)
    const pauseAudio = vi.spyOn(audio, "pause").mockImplementation(() => {})
    const pauseVideo = vi.spyOn(video, "pause").mockImplementation(() => {})
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!

    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".preview-button")!.click()
    await editor.updateComplete

    expect(execute).toHaveBeenCalledWith({type: "cancelMediaCapture"})
    expect(pauseAudio).toHaveBeenCalledOnce()
    expect(pauseVideo).toHaveBeenCalledOnce()
    expect(audio.hasAttribute("autoplay")).toBe(true)
    expect(iframe.hidden).toBe(true)
  })

  it.each(["Open", "New"])("returns to editing when %s replaces a document in Preview", async action => {
    const {editor, iframe} = await mountEditor()
    const host = editor as any
    const initializeFrame = host.initializeEditorFrame.bind(host)
    vi.spyOn(host as {initializeEditorFrame(frame: HTMLIFrameElement): void}, "initializeEditorFrame").mockImplementation(frame => {
      if(frame === host.editorIframe()) wirePackageLoadCompletion(frame.contentWindow!)
      initializeFrame(frame)
    })
    const root = editor.shadowRoot!
    const ribbon = root.querySelector<AppRibbon>("app-ribbon")!
    iframe.contentDocument!.body.innerHTML = "<p>Previous lesson</p>"
    await host.enterPreview()
    await vi.waitFor(() => expect(root.querySelector("iframe.preview-frame")).not.toBeNull())
    expect(iframe.hidden).toBe(true)
    vi.stubGlobal("confirm", () => true)

    if(action === "Open") {
      const file = new File(["<p>Opened lesson</p>"], "opened.html", {type: "text/html"})
      const picker = vi.fn().mockRejectedValueOnce(new DOMException("Cancelled", "AbortError"))
        .mockResolvedValueOnce([{name: file.name, getFile: async () => file}])
      vi.stubGlobal("showOpenFilePicker", picker)
      vi.spyOn(host, "rememberOpenedDocument").mockResolvedValue({id: "opened", kind: "local"})
      const openFromMenu = async () => {
        ribbon.shadowRoot!.querySelector('ribbon-tab[label="File"]')!
          .dispatchEvent(new CustomEvent("ribbon-tab-select", {detail: {label: "File"}, bubbles: true}))
        await ribbon.updateComplete
        const menu = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
        await menu.updateComplete
        menu.shadowRoot!.querySelector<HTMLButtonElement>('button[title="Open"]')!.click()
      }
      const preview = root.querySelector("iframe.preview-frame")
      await openFromMenu()
      await vi.waitFor(() => expect(host.fileOperationActive).toBe(false))
      expect(picker).toHaveBeenCalledOnce()
      expect(root.querySelector("iframe.preview-frame")).toBe(preview)
      await openFromMenu()
    }
    else {
      document.dispatchEvent(new KeyboardEvent("keydown", {key: "N", code: "KeyN", altKey: true, shiftKey: true, cancelable: true}))
    }

    await vi.waitFor(() => expect(host.frameRevision).toBe(1))
    await editor.updateComplete
    const replacement = root.querySelector<HTMLIFrameElement>("iframe.editor-frame")!
    expect(replacement).not.toBe(iframe)
    await vi.waitFor(() => expect(host.fileOperationActive).toBe(false))
    await editor.updateComplete
    expect(root.querySelector("iframe.preview-frame")).toBeNull()
    expect(replacement.hidden).toBe(false)
    expect(replacement.inert).toBe(false)
    expect(replacement.contentDocument!.body.textContent?.trim()).toBe(action === "Open" ? "Opened lesson" : "")
    expect(host.previewEditingLocked).toBe(false)
  })

  it("removes authored executable content from the preview copy", async () => {
    const {editor, iframe} = await mountEditor()
    iframe.contentDocument!.body.innerHTML = '<style>body { display: none }</style><link rel="stylesheet"><button onclick="alert(1)" formaction="javascript:alert(2)" srcdoc="<script>evil()</script>" style="color: red">Run</button><script>window.evil = true</script>'
    const previewHTML = (editor as unknown as {currentPreviewHTML(): string}).currentPreviewHTML()
    const preview = new DOMParser().parseFromString(previewHTML, "text/html")
    const button = preview.querySelector("button")!
    expect(button.textContent).toBe("Run")
    expect(button.getAttribute("style")).toBe("color: red")
    expect(preview.querySelector('[onclick], [formaction], [srcdoc], [href^="javascript:"]')).toBeNull()
    expect(Array.from(preview.querySelectorAll("style"), style => style.textContent)).toContain("body { display: none }")
    expect(Array.from(preview.querySelectorAll("script"), script => script.textContent)).not.toContain("window.evil = true")
  })

  it("preserves authored carousel fragments while stripping scripts from the preview copy", async () => {
    const {editor, iframe} = await mountEditor()
    iframe.contentDocument!.body.className = "ww-slides"
    iframe.contentDocument!.body.innerHTML = '<nav class="ww-slides-navigation"><a href="#slide-one">Slide one</a></nav><section id="slide-one" class="ww-slide">One</section><script>window.untrusted = true</script>'

    const source = iframe.contentDocument!
    expect(source.querySelector<HTMLAnchorElement>('nav.ww-slides-navigation a')!.getAttribute("href")).toBe("#slide-one")
    const previewHTML = (editor as unknown as {currentPreviewHTML(): string}).currentPreviewHTML()
    const preview = new DOMParser().parseFromString(previewHTML, "text/html")
    expect(preview.querySelector<HTMLAnchorElement>('nav.ww-slides-navigation a')!.getAttribute("href")).toBe("#slide-one")
    expect(preview.querySelectorAll("script")).toHaveLength(0)
    expect(source.querySelector("script")).not.toBeNull()
  })

  it("includes the scoped registry adapter before widget modules in preview", async () => {
    const {editor, iframe} = await mountEditor()
    ;(editor as unknown as {installedPackages: WebWriterPackage[]}).installedPackages = [demoPackage]
    iframe.contentDocument!.body.innerHTML = '<webwriter-demo contenteditable="true"></webwriter-demo>'
    const previewHTML = (editor as unknown as {currentPreviewHTML(): string}).currentPreviewHTML()
    const parsed = new DOMParser().parseFromString(previewHTML, "text/html")
    const scripts = Array.from(parsed.querySelectorAll("script"))
    const policy = parsed.querySelector('meta[http-equiv="Content-Security-Policy"]')!.getAttribute("content")!
    const nonce = /'nonce-([^']+)'/.exec(policy)![1]
    expect(scripts.every(script => script.getAttribute("nonce") === nonce)).toBe(true)
    expect(scripts[0].id).toBe("webwriter-scoped-registry")
    expect(scripts[0].textContent).toBeTruthy()
    expect(scripts[0].hasAttribute("src")).toBe(false)
    expect(scripts.slice(1).filter(script => script.hasAttribute("src")).map(script => script.src)).toEqual(demoPackage.scripts)
    expect(parsed.querySelector("webwriter-demo")?.getAttribute("contenteditable")).toBe("true")
    expect(parsed.body.innerHTML).not.toContain("◆")
  })

  it("selects only present widgets' assets and refreshes after DOM changes", async () => {
    const {editor, iframe} = await mountEditor()
    const usedScript = "https://example.test/used.js"
    const usedStyle = "https://example.test/used.css"
    const unusedScript = "https://example.test/unused.js"
    const unusedStyle = "https://example.test/unused.css"
    ;(editor as any).installedPackages = [{
      ...demoPackage,
      scripts: [usedScript, unusedScript], styles: [usedStyle, unusedStyle],
      members: [
        {...demoPackage.members[0], tagName: "used-widget", scriptUrl: usedScript, styleUrl: usedStyle},
        {...demoPackage.members[0], tagName: "unused-widget", scriptUrl: unusedScript, styleUrl: unusedStyle},
      ],
    }]
    const source = iframe.contentDocument!
    source.body.innerHTML = '<section><template><used-widget></used-widget></template><used-widget></used-widget></section>'
    const preview = () => new DOMParser().parseFromString((editor as any).currentPreviewHTML(), "text/html")
    const parsed = preview()
    expect(parsed.querySelector("#webwriter-scoped-registry")?.textContent).toBeTruthy()
    expect(Array.from(parsed.querySelectorAll("script[src]")).map(script => script.getAttribute("src"))).toEqual([usedScript])
    expect(Array.from(parsed.querySelectorAll('link[rel="stylesheet"]')).map(link => link.getAttribute("href"))).toEqual([usedStyle])
    source.body.replaceChildren()
    const empty = preview()
    expect(empty.querySelector("script[src], link[rel='stylesheet']")).toBeNull()
    expect(empty.getElementById("webwriter-document-viewer")).not.toBeNull()
    expect(empty.querySelector('meta[http-equiv="Content-Security-Policy"]')!.getAttribute("content")).not.toContain("unsafe-eval")
  })

  it("adds the canvas layout runtime only when needed and trusts its nonce", async () => {
    const {editor, iframe} = await mountEditor()
    const source = iframe.contentDocument!
    source.body.className = "ww-canvas"
    source.body.innerHTML = '<p>Canvas content</p><script id="webwriter-canvas-viewer">untrusted()</script>'
    const preview = () => new DOMParser().parseFromString((editor as any).currentPreviewHTML(), "text/html")
    const parsed = preview()
    const scripts = parsed.querySelectorAll("script")
    expect(scripts).toHaveLength(1)
    expect(scripts[0].id).toBe("webwriter-canvas-viewer")
    expect(scripts[0].hasAttribute("src")).toBe(false)
    expect(scripts[0].textContent?.includes("function loadCanvasSnapdom()")).toBe(true)
    expect(scripts[0].textContent).not.toContain("untrusted()")
    const policy = parsed.querySelector('meta[http-equiv="Content-Security-Policy"]')!.getAttribute("content")!
    expect(scripts[0].getAttribute("nonce")).toBe(/'nonce-([^']+)'/.exec(policy)![1])
    expect(source.getElementById("webwriter-canvas-viewer")!.textContent).toBe("untrusted()")
    source.body.className = "ww-slides"
    expect(preview().querySelector("script")).toBeNull()
  })

  it("adds the optional document reader to preview with a trusted nonce and delegates preview permissions", async () => {
    const {editor, iframe} = await mountEditor()
    const source = iframe.contentDocument!
    source.body.innerHTML = '<h1 id="intro">Intro</h1><figure id="diagram"><img><figcaption>Diagram</figcaption></figure><script id="webwriter-document-viewer">untrusted()</script>'
    const preview = new DOMParser().parseFromString((editor as any).currentPreviewHTML(), "text/html")
    const script = preview.getElementById("webwriter-document-viewer")!
    expect(script.hasAttribute("src")).toBe(false)
    expect(script.textContent?.includes("Document information and actions")).toBe(true)
    expect(script.textContent).not.toContain("untrusted()")
    const policy = preview.querySelector('meta[http-equiv="Content-Security-Policy"]')!.getAttribute("content")!
    expect(script.getAttribute("nonce")).toBe(/'nonce-([^']+)'/.exec(policy)![1])
    expect(source.getElementById("webwriter-document-viewer")!.textContent).toBe("untrusted()")
    ;(editor as any).previewActive = true
    await editor.updateComplete
    const previewFrame = editor.shadowRoot!.querySelector("iframe.preview-frame")!
    expect(previewFrame.hasAttribute("allowfullscreen")).toBe(true)
    expect(previewFrame.getAttribute("allow")?.split("; ")).toEqual([
      "camera", "microphone", "display-capture", "geolocation", "clipboard-read", "clipboard-write",
      "accelerometer", "gyroscope", "magnetometer",
    ])
    expect(previewFrame.getAttribute("sandbox")).toContain("allow-modals")
    expect(previewFrame.getAttribute("sandbox")).toContain("allow-popups allow-popups-to-escape-sandbox")
  })

  it("saves from the document pane only through an authenticated preview message", async () => {
    const {editor} = await mountEditor()
    ;(editor as any).previewActive = true
    await editor.updateComplete
    const frame = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.preview-frame")!
    const download = vi.spyOn(editor as any, "downloadDocument").mockResolvedValue(undefined)
    const message = (source: Window | null, nonce: string, origin = window.location.origin) => new MessageEvent("message", {
      source, origin, data: {type: "preview-frame-save", bridgeNonce: nonce},
    })
    const nonce = (editor as any).bridgeNonce
    expect((editor as any).handlePreviewMessage(message(window, nonce))).toBe(false)
    expect((editor as any).handlePreviewMessage(message(frame.contentWindow, "wrong"))).toBe(false)
    expect((editor as any).handlePreviewMessage(message(frame.contentWindow, nonce, "https://untrusted.test"))).toBe(false)
    expect(download).not.toHaveBeenCalled()
    expect((editor as any).handlePreviewMessage(message(frame.contentWindow, nonce))).toBe(true)
    expect(download).toHaveBeenCalledOnce()
  })

})
