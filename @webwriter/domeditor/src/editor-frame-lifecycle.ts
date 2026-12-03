import {editorFrameOrigin} from "./frame-origins"

/** Bookkeeping for one host's editor iframe. The host owns the authored document and UI. */
export class EditorFrameLifecycle {
  private listeners: AbortController | null = null
  private requests = new Map<string, {resolve: (value: any) => void, reject: (reason: unknown) => void,
    timer: ReturnType<typeof setTimeout>}>()
  private readyPromise: Promise<Window> | null = null
  private readyResolve: ((window: Window) => void) | null = null
  private readyReject: ((reason: unknown) => void) | null = null
  private startupError: {revision: number, message: string} | null = null
  private shellRevision = -1
  private instanceId: string | null = null
  private initializedRevision = -1

  get shellInstanceId() { return this.instanceId }

  rememberShell(revision: number, instanceId?: string) {
    if(instanceId === undefined ? this.shellRevision === revision : this.instanceId === instanceId) return null
    const restarted = instanceId !== undefined && this.instanceId !== null && this.shellRevision === revision
    if(instanceId !== undefined) this.instanceId = instanceId
    this.shellRevision = revision
    return {restarted}
  }

  initialize(revision: number) {
    if(this.initializedRevision === revision) return false
    this.startupError = null
    this.initializedRevision = revision
    return true
  }

  resetInitialization() { this.initializedRevision = -1 }

  clearStartupError() { this.startupError = null }

  failStartup(revision: number, message: string) {
    this.startupError = {revision, message}
    this.readyReject?.(new Error(message))
  }

  get readyCallbacks() { return {resolve: this.readyResolve, reject: this.readyReject} }

  clearReadyCallbacks() {
    this.readyResolve = null
    this.readyReject = null
  }

  waitForWindow(revision: number, editorWindow: Window | null, packages: Promise<unknown> | null) {
    if(this.startupError?.revision === revision) return Promise.reject(new Error(this.startupError.message))
    if(editorWindow) return packages ? packages.then(() => editorWindow) : Promise.resolve(editorWindow)
    return this.readyPromise ??= new Promise<Window>((resolve, reject) => {
      this.readyResolve = resolve
      this.readyReject = reject
    })
  }

  rejectReadiness(error: Error) {
    this.readyPromise?.catch(() => {})
    this.readyReject?.(error)
    this.readyPromise = null
    this.clearReadyCallbacks()
  }

  startListeners() {
    this.listeners = new AbortController()
    return this.listeners.signal
  }

  detach(error: Error, onListenersDetached: () => void) {
    this.listeners?.abort()
    this.listeners = null
    onListenersDetached()
    for(const pending of this.requests.values()) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    this.requests.clear()
  }

  request(requestId: string, send: () => void, timeout: number) {
    return new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.requests.delete(requestId)
        reject(new Error("The editor frame did not respond"))
      }, timeout)
      this.requests.set(requestId, {resolve, reject, timer})
      try { send() }
      catch(error) {
        this.requests.delete(requestId)
        clearTimeout(timer)
        reject(error)
      }
    })
  }

  resolveRequest(requestId: string, response: unknown) {
    const pending = this.requests.get(requestId)
    if(!pending) return
    this.requests.delete(requestId)
    clearTimeout(pending.timer)
    pending.resolve(response)
  }
}

export function editorFrameShellURL(kind: "editor" | "preview", revision: number, bridgeNonce: string, embedded: boolean) {
  const url = new URL(`${import.meta.env.BASE_URL}frame-shell.html`, `${editorFrameOrigin()}/`)
  url.searchParams.set("kind", kind)
  url.searchParams.set("revision", String(revision))
  // An embedded editor's frames serve its embedding page if allowed by frame-origins.ts.
  if(embedded) url.searchParams.set("host", window.location.origin)
  url.hash = new URLSearchParams({nonce: bridgeNonce}).toString()
  return url.href
}

function editorFrameTargetOrigin(editorWindow: Window, opaque: boolean) {
  if(opaque) return editorFrameOrigin()
  const origin = editorWindow.location.origin
  if(origin && origin !== "null") return origin
  return window.location.origin === "null" ? "*" : window.location.origin
}

export function postToEditorFrame(editorWindow: Window, opaque: boolean, message: object) {
  try { editorWindow.postMessage(message, editorFrameTargetOrigin(editorWindow, opaque)) }
  catch(error) {
    // Happy DOM can report same-origin srcdoc recipients as opaque.
    if(globalThis.navigator?.userAgent.includes("HappyDOM") && error && typeof error === "object"
      && (error as {name?: unknown}).name === "SecurityError") {
      editorWindow.postMessage(message, "*")
      return
    }
    throw error
  }
}

export function isEditorFrameMessage(event: MessageEvent, editorWindow: Window | null | undefined,
  bridgeNonce: string, replicaId: string, attachedWindow?: Window | null) {
  const sourceMatches = event.source === editorWindow || event.source === attachedWindow
  const testOriginFallback = globalThis.navigator?.userAgent.includes("HappyDOM") && !event.origin
  return sourceMatches
    && event.data?.bridgeNonce === bridgeNonce
    && (event.data.documentReplicaId === undefined || event.data.documentReplicaId === replicaId)
    && (event.origin === window.location.origin || event.origin === editorFrameOrigin() || testOriginFallback)
}
