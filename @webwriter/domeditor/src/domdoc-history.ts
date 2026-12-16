import * as Y from "yjs"
import {stampUndo, widgetDataHistoryTime, widgetDataHistoryGroup, type WidgetDataBindings} from "./widget-data"
import type {DOMChangePreview, RelativeSelection} from "./domdoc"

const historySelection = Symbol("history-selection")

type HistorySelection = {before: RelativeSelection | null, after: RelativeSelection | null}
type UndoScope = Y.XmlElement | Y.Map<unknown>
type ParticipantHistory = Pick<WidgetDataBindings, "history" | "historyManagers" | "observeHistory" | "observeHistoryState"
  | "clearRedo" | "stopCapturing" | "startUndoGroup" | "endUndoGroup">

type ReviewBinding = {
  sync(): void
  flush(): void
  adoptNodePairs(): void
  destroy(): void
}

type HistoryHost = {
  scopes(): UndoScope[]
  captureTransaction(transaction: Y.Transaction): boolean
  sync(origin?: unknown): void
  commitPendingChanges(): void
  transact(change: (transaction: Y.Transaction) => void, origin: unknown): void
  selection(): RelativeSelection | null
  restoreSelection(selection: RelativeSelection): boolean
  isObserving(): boolean
  isPaused(): boolean
  startObserving(): void
  stopObserving(): void
  pauseSync(): void
  resumeSync(): void
  renderSource(): void
  openReview(doc: Y.Doc): ReviewBinding
}

/** Owns Yjs history and private review branches. The host owns the live DOM,
 * node pairing, and synchronization into whichever branch is displayed. */
export class SharedDOMHistory {
  #undoManager: Y.UndoManager
  readonly #capturedChanges = new Map<string, Y.UndoManager>()
  #activeDOMPreview: DOMChangePreview | null = null
  #renderedDoc: Y.Doc | null = null
  #renderedDocBinding: ReviewBinding | null = null
  readonly #renderedDocObservers = new Set<(doc: Y.Doc) => void>()
  #undoGroupDepth = 0
  #undoGroupTimeout = 0
  #undoGroup: object | undefined
  readonly #unobserveDataHistory: () => void
  readonly #unobserveDataHistoryState: () => void
  readonly #historyStateObservers = new Set<() => void>()
  readonly #historySelectionObservers = new Set<() => void>()
  #pendingHistorySelection: HistorySelection | undefined
  #restoredHistorySelection: RelativeSelection | null | undefined
  #historyStateQueued = false

  constructor(
    private readonly doc: Y.Doc,
    private readonly localEditOrigin: unknown,
    private readonly widgetData: ParticipantHistory,
    private readonly host: HistoryHost,
  ) {
    this.#undoManager = this.#createUndoManager()
    this.#unobserveDataHistory = this.widgetData.observeHistory(this.#clearRedo)
    this.#unobserveDataHistoryState = this.widgetData.observeHistoryState(this.#queueHistoryState)
  }

  #createUndoManager() {
    const manager = new Y.UndoManager(this.host.scopes(), {
      trackedOrigins: new Set([this.localEditOrigin]),
      captureTransaction: this.host.captureTransaction,
    })
    stampUndo(manager, () => this.#undoGroup, this.#clearRedo, this.#queueHistoryState)
    this.#trackHistorySelections(manager)
    return manager
  }

  resetUndoScopes() {
    this.#undoManager.destroy()
    this.#undoManager = this.#createUndoManager()
    this.#queueHistoryState()
  }

  finishSelectionCapture() {
    if(!this.#pendingHistorySelection) return
    this.#pendingHistorySelection.after = this.host.selection()
    this.#pendingHistorySelection = undefined
  }

  flushDOMChanges() {
    if(this.#renderedDocBinding) this.#renderedDocBinding.flush()
    else this.host.commitPendingChanges()
  }

  stopCapturing() {
    this.#undoManager.stopCapturing()
    this.widgetData.stopCapturing()
  }

  /** Keep an interactive DOM edit in one undo item even when the pointer
   * pauses longer than the normal typing capture window. Observation and
   * remote synchronization remain active throughout the interaction. */
  beginUndoGroup({captureInitialSelection = false} = {}) {
    this.host.sync()
    // The IME can first offer the unchanged text. By the time the first
    // Yjs mutation occurs, its replacement range can have reversed.
    const before = captureInitialSelection && !this.#undoGroupDepth ? this.host.selection() : null
    // Overlapping groups (an asynchronous widget action during a drag) end in
    // any order; only the outermost one restores the capture window.
    if(this.#undoGroupDepth++ === 0) {
      this.stopCapturing()
      this.#undoGroupTimeout = this.#undoManager.captureTimeout
      this.#undoManager.captureTimeout = Infinity
      this.#undoGroup = {}
      this.widgetData.startUndoGroup(this.#undoGroup)
    }
    let ended = false
    return () => {
      if(ended) return
      ended = true
      try {
        this.host.sync()
        // Commands can restore their selection after their last DOM mutation
        // has already been synchronized. Redo needs that final selection.
        const item = this.#undoManager.undoStack.at(-1)
        const selection = item?.meta.get(historySelection) as HistorySelection | undefined
        if(selection && item?.meta.get(widgetDataHistoryGroup) === this.#undoGroup) {
          if(before) selection.before = before
          selection.after = this.host.selection()
        }
      }
      finally {
        if(--this.#undoGroupDepth === 0) {
          this.#undoManager.captureTimeout = this.#undoGroupTimeout
          this.widgetData.endUndoGroup()
          this.#undoGroup = undefined
          this.stopCapturing()
        }
      }
    }
  }

  /** Captures one DOM mutation as an isolated Yjs change. Unlike the normal
   * local undo stack, the returned change can be undone later without
   * rewinding unrelated edits that happened after it. */
  captureDOMChange<T>(changeId: string, change: () => T) {
    if(this.#capturedChanges.has(changeId)) {
      throw new Error(`A captured change with id '${changeId}' already exists`)
    }
    const origin = {source: "domeditor-captured-change", changeId}
    const undoManager = new Y.UndoManager(this.host.scopes(), {
      trackedOrigins: new Set([origin]),
      captureTimeout: 0,
    })
    const wasObserving = this.host.isObserving()
    if(this.host.isPaused()) {
      undoManager.destroy()
      throw new Error("Cannot capture a DOM change while DOM synchronization is paused")
    }
    // Earlier edits are not part of the captured change.
    this.host.commitPendingChanges()
    this.host.stopObserving()
    try {
      const result = change()
      this.host.sync(origin)
      undoManager.stopCapturing()
      this.#capturedChanges.set(changeId, undoManager)
      return result
    }
    catch(error) {
      try {
        this.host.renderSource()
      }
      finally {
        undoManager.destroy()
      }
      throw error
    }
    finally {
      if(wasObserving) this.host.startObserving()
    }
  }

  /** The displayed tree can temporarily be a private review branch. */
  observeRenderedDoc(listener: (doc: Y.Doc) => void) {
    this.#renderedDocObservers.add(listener)
    listener(this.#renderedDoc ?? this.doc)
    return () => { this.#renderedDocObservers.delete(listener) }
  }

  /** Renders a private CRDT branch into the authored DOM. Remote updates keep
   * accumulating in the source document and are merged with the branch only
   * if the caller accepts it. */
  beginDOMPreview(): DOMChangePreview {
    if(this.#activeDOMPreview || this.host.isPaused()) {
      throw new Error("Another temporary DOM rendering is already active")
    }

    this.host.sync()
    const wasObserving = this.host.isObserving()
    const sourceScopes = this.host.scopes()
    const sourceStateVector = Y.encodeStateVector(this.doc)
    const previewYDoc = new Y.Doc()
    Y.applyUpdate(previewYDoc, Y.encodeStateAsUpdate(this.doc))
    this.host.pauseSync()

    let binding: ReviewBinding
    try {
      binding = this.host.openReview(previewYDoc)
    }
    catch(error) {
      previewYDoc.destroy()
      this.host.resumeSync()
      if(!wasObserving) this.host.stopObserving()
      throw error
    }

    let active = true, sourceChanged = false
    const onSourceUpdate = () => { sourceChanged = true }
    this.doc.on("update", onSourceUpdate)
    const finish = () => {
      if(!active) return false
      active = false
      this.doc.off("update", onSourceUpdate)
      try { binding.destroy() }
      finally {
        this.#activeDOMPreview = null
        this.#renderedDocBinding = null
        try { this.host.resumeSync() }
        finally {
          if(!wasObserving) this.host.stopObserving()
          this.#renderedDoc = null
          this.#renderedDocObservers.forEach(listener => listener(this.doc))
        }
      }
      return true
    }
    const preview: DOMChangePreview = {
      get active() {
        return active
      },
      accept: (changeId, validate) => {
        if(!active) return false
        if(this.#capturedChanges.has(changeId)) {
          throw new Error(`A captured change with id '${changeId}' already exists`)
        }
        // A concurrent initial election can replace the entire mirror.
        // Changes to the discarded tree cannot be applied to its successor.
        if(this.host.scopes().some((scope, index) => scope !== sourceScopes[index])) {
          finish()
          return false
        }
        binding.sync()
        if(validate) {
          // Reconcile edits received during review into the private branch first.
          // Validation can compare the DOM across the merge and still reject
          // the preview before the AI update is published.
          validate(sourceChanged ? () => Y.applyUpdate(previewYDoc, Y.encodeStateAsUpdate(this.doc, sourceStateVector)) : undefined)
        }
        const update = Y.encodeStateAsUpdate(previewYDoc, sourceStateVector)
        this.#applyCapturedUpdate(changeId, update)
        binding.adoptNodePairs()
        finish()
        return true
      },
      reject: finish,
    }
    this.#activeDOMPreview = preview
    this.#renderedDoc = previewYDoc
    this.#renderedDocBinding = binding
    this.#renderedDocObservers.forEach(listener => listener(previewYDoc))
    return preview
  }

  #applyCapturedUpdate(changeId: string, update: Uint8Array) {
    if(this.#capturedChanges.has(changeId)) {
      throw new Error(`A captured change with id '${changeId}' already exists`)
    }
    const origin = {source: "domeditor-captured-update", changeId}
    const undoManager = new Y.UndoManager(this.host.scopes(), {
      trackedOrigins: new Set([origin]),
      captureTimeout: 0,
    })
    try {
      this.host.transact(transaction => {
        // applyUpdate marks its enclosing transaction as remote. Accepting our
        // own private branch also writes a local author stamp, which Yjs would
        // otherwise mistake for a client ID collision.
        const {local} = transaction
        try { Y.applyUpdate(this.doc, update, origin) }
        finally { transaction.local = local }
      }, origin)
      undoManager.stopCapturing()
      this.#capturedChanges.set(changeId, undoManager)
    }
    catch(error) {
      undoManager.destroy()
      throw error
    }
  }

  hasCapturedChange(changeId: string) {
    return this.#capturedChanges.has(changeId)
  }

  /** Selectively undoes one captured change, preserving later local and
   * remote Yjs transactions. */
  undoCapturedChange(changeId: string) {
    return this.#applyCapturedHistory(changeId, "undo")
  }

  redoCapturedChange(changeId: string) {
    return this.#applyCapturedHistory(changeId, "redo")
  }

  #applyCapturedHistory(changeId: string, kind: "undo" | "redo") {
    const undoManager = this.#capturedChanges.get(changeId)
    if(!undoManager || this.host.isPaused()) return false
    this.host.commitPendingChanges()
    return Boolean(undoManager[kind]())
  }

  get canUndo() { return this.#undoManager.canUndo() || Boolean(this.widgetData.history("undo")) }

  get canRedo() { return this.#undoManager.canRedo() || Boolean(this.widgetData.history("redo")) }

  observeHistoryState(callback: () => void) {
    this.#historyStateObservers.add(callback)
    return () => { this.#historyStateObservers.delete(callback) }
  }

  /** Local history restoration only; remote edits must not reveal a selection. */
  observeHistorySelection(callback: () => void) {
    this.#historySelectionObservers.add(callback)
    return () => { this.#historySelectionObservers.delete(callback) }
  }

  #trackHistorySelections(manager: Y.UndoManager) {
    const capture = ({stackItem}: {stackItem: {meta: Map<unknown, unknown>}}) => {
      if(manager.undoing || manager.redoing) {
        const stored = manager.currStackItem?.meta.get(historySelection)
        if(stored) stackItem.meta.set(historySelection, stored)
        return
      }
      let stored = stackItem.meta.get(historySelection) as HistorySelection | undefined
      if(!stored) {
        stored = {before: this.host.selection(), after: null}
        stackItem.meta.set(historySelection, stored)
      }
      this.#pendingHistorySelection = stored
    }
    manager.on("stack-item-added", capture)
    manager.on("stack-item-updated", capture)
    manager.on("stack-item-popped", ({stackItem, type}) => {
      const stored = stackItem.meta.get(historySelection) as HistorySelection | undefined
      this.#restoredHistorySelection = stored?.[type === "undo" ? "before" : "after"]
    })
  }

  readonly #queueHistoryState = () => {
    if(this.#historyStateQueued || !this.#historyStateObservers.size) return
    this.#historyStateQueued = true
    queueMicrotask(() => {
      this.#historyStateQueued = false
      this.#historyStateObservers.forEach(callback => callback())
    })
  }

  undo() {
    this.host.commitPendingChanges()
    this.#applyHistory("undo")
  }

  redo() {
    this.host.commitPendingChanges()
    this.#applyHistory("redo")
  }

  readonly #clearRedo = () => {
    this.#undoManager.clear(false, true)
    this.widgetData.clearRedo()
  }

  #applyHistory(kind: "undo" | "redo") {
    this.#restoredHistorySelection = undefined
    const latest = this.#historyManager(kind)
    const stack = (manager: Y.UndoManager) => kind === "undo" ? manager.undoStack : manager.redoStack
    const group = stack(latest).at(-1)?.meta.get(widgetDataHistoryGroup)
    if(!group) latest[kind]()
    else {
      // Data must be undone before DOM edits can remove its binding; redo the
      // DOM first so restored widgets are present when data is rendered.
      const data = this.widgetData.historyManagers(kind)
      const managers = kind === "undo" ? [...data, this.#undoManager] : [this.#undoManager, ...data]
      for(const manager of new Set(managers)) {
        if(stack(manager).at(-1)?.meta.get(widgetDataHistoryGroup) === group) manager[kind]()
      }
    }
    const selection = this.#restoredHistorySelection
    if(selection && this.host.restoreSelection(selection)) {
      this.#historySelectionObservers.forEach(callback => callback())
    }
  }

  #historyManager(kind: "undo" | "redo") {
    const data = this.widgetData.history(kind)
    const stack = kind === "undo" ? this.#undoManager.undoStack : this.#undoManager.redoStack
    const dataStack = data && (kind === "undo" ? data.undoStack : data.redoStack)
    return data && Number(dataStack?.at(-1)?.meta.get(widgetDataHistoryTime) ?? 0) > Number(stack.at(-1)?.meta.get(widgetDataHistoryTime) ?? 0)
      ? data : this.#undoManager
  }

  /** Reject while the host can still render the source, then detach listeners. */
  detachObservers() {
    this.#activeDOMPreview?.reject()
    this.#renderedDocObservers.clear()
    this.#unobserveDataHistory()
    this.#unobserveDataHistoryState()
    this.#historyStateObservers.clear()
    this.#historySelectionObservers.clear()
  }

  destroy() {
    this.#undoManager.destroy()
    this.#capturedChanges.forEach(manager => manager.destroy())
    this.#capturedChanges.clear()
  }
}
