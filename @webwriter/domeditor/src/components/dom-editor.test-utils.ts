import * as Y from "yjs"
import {nothing} from "lit"
import {SharedDOMDoc} from "../domdoc"
import {restoreSnapshotTextNodeRuns, emptyVersionHistoryState, executeCompleteEvent, loadWidgetsMessage, markStateChangeEvent} from "../editor-bridge"
import type {EditorDocumentUpdate} from "../editor-document-sync"
import {DomEditor} from "./dom-editor"
import {INSTALLED_PACKAGES_STORAGE_KEY, WebWriterPackageRegistry, type WebWriterPackage} from "../packages"
import {createReplayWorkerHandler, type ReplayWorkerRequest, type ReplayWorkerResponse} from "../live-session-replay-worker"
import {APP_SETTINGS_STORAGE_KEY} from "../app-settings"

type SpyLike = {
  spyOn: (obj: any, method: any, accessType?: any) => any
  restoreAllMocks: () => any
  unstubAllGlobals: () => any
}

export class ReplayTestWorker {
  onmessage: ((event: {data: ReplayWorkerResponse}) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  onmessageerror: (() => void) | null = null
  private readonly handler = createReplayWorkerHandler()
  private queue = Promise.resolve()
  private stopped = false
  postMessage(request: ReplayWorkerRequest) {
    this.queue = this.queue.then(async () => {
      if(this.stopped) return
      const response = await this.handler.handle(request)
      if(!this.stopped) this.onmessage?.({data: response})
    })
  }
  terminate() { this.stopped = true; this.handler.close() }
}

/** The session part of a mocked BackendClient whose service offers saved documents. */
export const documentsSession = {capabilities: ["documents"]}

export const configureCloudStorage = (host: any) => {
  host.settings = {...host.settings, cloudServicesConfigured: true, activeCloudServiceId: "test-cloud",
    cloudServices: [{id: "test-cloud", type: "url", url: "http://localhost:1234/api", username: "Tester", authentication: "none"}]}
}

export function seedRecoveryDraft(editor: DomEditor) {
  const record = {id: crypto.randomUUID(), title: "Draft", updatedAt: 1}
  Object.assign(editor, {activeDocumentRecovery: {id: record.id, release() {}}, documentRecoveryCheckpoint: record})
  return record
}

export const demoPackage: WebWriterPackage = {
  name: "@webwriter/demo",
  version: "1.0.0",
  label: "Demo",
  description: "Demo package",
  iconUrl: "https://example.com/demo.svg",
  authors: ["Ada"],
  license: "MIT",
  keywords: ["webwriter-widget"],
  links: {},
  scripts: ["https://cdn.jsdelivr.net/npm/@webwriter/demo@1.0.0/dist/demo.js"],
  styles: ["https://cdn.jsdelivr.net/npm/@webwriter/demo@1.0.0/dist/demo.css"],
  members: [{
    id: "@webwriter/demo@1.0.0:./widgets/webwriter-demo",
    packageName: "@webwriter/demo",
    packageVersion: "1.0.0",
    exportName: "./widgets/webwriter-demo.*",
    kind: "widget",
    label: "Demo Widget",
    insertable: true,
    iconUrl: "https://example.com/demo.svg",
    tagName: "webwriter-demo",
  }, {
    id: "@webwriter/demo@1.0.0:./snippets/demo",
    packageName: "@webwriter/demo",
    packageVersion: "1.0.0",
    exportName: "./snippets/demo.html",
    kind: "snippet",
    label: "Demo Snippet",
    insertable: true,
    htmlUrl: `data:text/html,${encodeURIComponent("<p>Package snippet</p>")}`,
  }],
}

export const localPackageDirectory = (withBundle: boolean | {current: boolean} = true, packageName = "@local/demo") => {
  const bundleAvailable = () => typeof withBundle === "boolean" ? withBundle : withBundle.current
  const manifest = JSON.stringify({
    name: packageName,
    version: "0.1.0",
    keywords: ["webwriter-widget"],
    exports: {
      "./widgets/local-demo.*": {source: "./src/local-demo.ts", default: "./dist/local-demo.*"},
    },
  })
  const file = (name: string, contents: string) => ({
    name,
    kind: "file",
    getFile: async () => new File([contents], name, {type: name.endsWith(".js") ? "text/javascript" : "application/json", lastModified: 1}),
  })
  const dist = {
    name: "dist",
    kind: "directory",
    getDirectoryHandle: async () => { throw Object.assign(new Error("Missing directory"), {name: "NotFoundError"}) },
    getFileHandle: async (name: string) => {
      if(bundleAvailable() && name === "local-demo.js") return file(name, "customElements.define('local-demo', class extends HTMLElement {})")
      throw Object.assign(new Error(`Missing ${name}`), {name: "NotFoundError"})
    },
  }
  return {
    name: "demo-package",
    kind: "directory",
    getFileHandle: async (name: string) => {
      if(name === "package.json") return file(name, manifest)
      throw Object.assign(new Error(`Missing ${name}`), {name: "NotFoundError"})
    },
    getDirectoryHandle: async (name: string) => {
      if(name === "dist") return dist
      throw Object.assign(new Error(`Missing ${name}`), {name: "NotFoundError"})
    },
  } as unknown as FileSystemDirectoryHandle
}

export function completePendingPackageLoad(editor: DomEditor) {
  const requestId = [...(editor as any).pendingExecutions.keys()]
    .find((id: string) => id.startsWith("packages-"))
  if(!requestId) throw new Error("No pending package load request")
  const editorWindow = (editor as any).editorWindow as Window
  window.dispatchEvent(new MessageEvent("message", {
    data: {
      type: executeCompleteEvent,
      detail: {requestId, result: undefined},
      bridgeNonce: (editor as any).bridgeNonce,
    },
    source: editorWindow,
    origin: window.location.origin,
  }))
}

export function dispatchMarkState(editor: DomEditor, editorWindow: Window, detail: Record<string, unknown>) {
  window.dispatchEvent(new MessageEvent("message", {
    data: {type: markStateChangeEvent, detail, bridgeNonce: (editor as any).bridgeNonce},
    source: editorWindow,
    origin: window.location.origin,
  }))
}

export function createDomEditorHarness(spy: SpyLike) {
  const mountedEditors = new Set<DomEditor>()
  const testMirrors: SharedDOMDoc[] = []
  const frameMirrorSources = new WeakMap<object, {owner: Document, shared: SharedDOMDoc, vector: Uint8Array}>()

  function mockSaveSnapshot(editor: DomEditor, source: string) {
    return spy.spyOn(editor, "execute").mockImplementation(async (action: {type: string}) => {
      if(action.type === "prepareVersionSave") return {checkpointId: "saved-checkpoint", source}
      if(action.type === "recordVersionSave") return emptyVersionHistoryState()
      return source
    })
  }

  function wirePackageLoadCompletion(editorWindow: Window): {mock: {calls: Array<[any, ...any[]]>}} {
    const postMessage = spy.spyOn(editorWindow, "postMessage")
    postMessage.mockImplementation((message: any) => {
      if(message?.type !== loadWidgetsMessage || typeof message.requestId !== "string") return
      queueMicrotask(() => window.dispatchEvent(new MessageEvent("message", {
        data: {
          type: executeCompleteEvent,
          detail: {requestId: message.requestId, result: undefined},
          bridgeNonce: message.bridgeNonce,
        },
        source: editorWindow,
        origin: window.location.origin,
      })))
    })
    return postMessage
  }

  async function mountEditor(configure?: (editor: DomEditor) => void) {
    const editor = new DomEditor()
    mountedEditors.add(editor)
    Object.assign(editor, {frameStarted: true})
    configure?.(editor)
    document.body.append(editor)
    await editor.updateComplete
    const iframe = editor.shadowRoot!.querySelector("iframe")!
    // Virtual frames do not execute DOMEditor, which supplies the initial paragraph.
    if(!iframe.contentDocument!.body.childNodes.length) {
      iframe.contentDocument!.body.append(iframe.contentDocument!.createElement("p"))
    }
    wirePackageLoadCompletion(iframe.contentWindow!)
    iframe.dispatchEvent(new Event("load"))
    await (editor as any).packageLoadPromise
    return {editor, iframe, editorWindow: iframe.contentWindow!}
  }

  function frameUpdate(host: any, source: Document | string, textNodeRuns?: unknown): EditorDocumentUpdate & {bridgeNonce: string} {
    if(host.editorOpaque) { host.documentTreeObserver?.disconnect(); host.documentTreeObserver = null }
    const owner = typeof source === "string" ? new DOMParser().parseFromString(source, "text/html") : source
    if(textNodeRuns) restoreSnapshotTextNodeRuns(owner.body, textNodeRuns)
    let state = frameMirrorSources.get(host)
    const reset = !state || state.owner !== owner || !host.documentReplica
    if(reset) {
      const shared = new SharedDOMDoc(undefined, undefined, ["contenteditable", "spellcheck"], ["◆"], {root: owner.body})
      testMirrors.push(shared)
      state = {owner, shared, vector: new Uint8Array([0])}
      frameMirrorSources.set(host, state)
    }
    state!.shared.flushDOMChanges()
    const update = Y.encodeStateAsUpdate(state!.shared.doc, reset ? undefined : state!.vector)
    state!.vector = Y.encodeStateVector(state!.shared.doc)
    return {type: "editor-frame-update", bridgeNonce: host.bridgeNonce, replicaId: host.documentReplicaId, sequence: host.documentReplicaSequence + 1,
      reset, update, doctype: null}
  }

  function setup() {
    spy.spyOn(WebWriterPackageRegistry.prototype, "search").mockResolvedValue([])
    spy.spyOn(WebWriterPackageRegistry.prototype, "latestCompatibleVersion").mockImplementation(async (_name: string, version: string) => version)
    spy.spyOn(WebWriterPackageRegistry.prototype, "publishedPackageManifest").mockImplementation(async (name: string, version: string) => ({name, version, deprecated: undefined}))
    // Bridge messages in these component tests are dispatched directly instead
    // of crossing the iframe's postMessage implementation. Add the same
    // per-editor nonce that production messages carry so tests exercise the
    // authenticated path rather than bypassing it.
    const dispatch = window.dispatchEvent.bind(window)
    spy.spyOn(window, "dispatchEvent").mockImplementation((event: Event) => {
      const editor = document.body.querySelector("dom-editor") as unknown as {bridgeNonce?: string} | null
      if(event instanceof MessageEvent && editor && event.data && typeof event.data === "object"
        && typeof editor.bridgeNonce === "string" && !("bridgeNonce" in event.data)) {
        event = new MessageEvent(event.type, {
          data: {...event.data, bridgeNonce: editor.bridgeNonce},
          source: event.source,
          origin: event.origin,
        })
      }
      return dispatch(event)
    })
  }

  async function teardown() {
    testMirrors.splice(0).forEach(shared => shared.destroy())
    spy.restoreAllMocks()
    spy.unstubAllGlobals()
    const editors = new Set([...mountedEditors, ...document.body.querySelectorAll<DomEditor>("dom-editor")])
    // Release Happy DOM's nested iframe documents before detaching editors. A
    // preview test can leave both the editor and preview browsing contexts alive
    // until the next GC cycle, which makes the later tests time out as a suite.
    const frames = [
      ...document.body.querySelectorAll<HTMLIFrameElement>("iframe"),
      ...Array.from(editors)
        .flatMap(editor => Array.from(editor.shadowRoot?.querySelectorAll<HTMLIFrameElement>("iframe") ?? [])),
    ]
    frames.forEach(iframe => iframe.remove())
    document.body.replaceChildren()
    // Vitest retains restored spies, including their target instances. Release
    // each discarded fixture's Lit tree, even if a test detached its editor.
    for(const editor of editors) {
      editor.remove()
      Object.assign(editor, {render: () => nothing})
      editor.requestUpdate()
      await editor.updateComplete
    }
    mountedEditors.clear()
    const url = new URL(location.href)
    url.searchParams.delete("open")
    url.searchParams.delete("example")
    url.searchParams.delete("layout")
    history.replaceState(history.state, "", url.href)
    localStorage.removeItem(INSTALLED_PACKAGES_STORAGE_KEY)
    localStorage.removeItem(APP_SETTINGS_STORAGE_KEY)
    localStorage.removeItem("webwriter_pinned_document_v1")
    await (window as unknown as {happyDOM: {abort(): Promise<void>}}).happyDOM.abort()
  }

  return {
    mountedEditors,
    mockSaveSnapshot,
    wirePackageLoadCompletion,
    mountEditor,
    frameUpdate,
    setup,
    teardown,
  }
}
