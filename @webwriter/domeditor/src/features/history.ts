import * as Y from "yjs"
import {toHexString} from "lib0/buffer"
import {digest} from "lib0/hash/sha256"
import {DocumentListenerMap, EditorFeature} from "."
import {
  type VersionHistoryChanges,
  type VersionHistoryComment,
  type VersionHistoryState,
  type VersionHistoryUser,
  type UndoState,
} from "../editor-bridge"
import {authoredClassValue, isAppendixInteraction, isEditorOwnedAttribute, isEditorOwnedClass, isFormControlInteraction, isOnApple, isWidgetShadowInteraction, modifierKeyDown, widgetHostForShadowInteraction} from "../utility"
import {collaborationUserIdentity} from "../user-identity"
import {hydrateWidgetGroupings} from "../widget-grouping-dom"
import {safeCssColor} from "../css-color"
import {isAuthoredContentEditableMutation, isEditorOnlyNode, isInsideEditorOnlyNode} from "../editor-artifacts"
import {inlineMediaHTML} from "../serialization-primitives"
import {withDocumentCard} from "../document-card"

// Older checkpoints store plain HTML. New checkpoints keep large, unchanged
// data URLs once in the shared document, independently of checkpoint count.
type PackedSource = {html: string, assets: {offset: number, id: string}[]}
type CheckpointSource = string | PackedSource
const historyAssetPrefix = "data:application/x-webwriter-history-asset,"
const historyAssetMinimumLength = 4096
const assetEncoder = new TextEncoder()

type StoredCheckpoint = {
  id: string
  timestamp: number
  label: string
  user: VersionHistoryUser
  changes: VersionHistoryChanges
  source: CheckpointSource
  restoredFrom?: string
  /** When the run of coalesced automatic checkpoints this one continues began. */
  startedAt?: number
}

type StoredComment = VersionHistoryComment

type StoredVersion = StoredCheckpoint & {checkpointIds: string[]}

type PreparedCheckpoint = {
  source: string
  /** Counted against `changesBase`, the checkpoint source expected to precede this one. */
  changes?: VersionHistoryChanges
  changesBase?: CheckpointSource
  restoredFrom?: string
  stateDiff?: {beforeSource: CheckpointSource, afterSource: CheckpointSource, changes: VersionHistoryChanges}
}

const checkpointDelay = 700
// Every checkpoint stores the whole document in the shared Y.Doc of each
// replica, so automatic checkpoints are kept coarse. One is recorded when the
// window of its run ends, or earlier where history is read or the page is
// hidden. Within the window, an author's newest one is replaced, not appended.
export const checkpointCoalescingWindow = 5 * 60_000
// Automatic checkpoints kept beyond those that a saved version, comment,
// restore, pending save, or open preview still refers to. The oldest go first.
export const maxAutomaticCheckpoints = 40
const deferredCheckpointSize = 100000
const unsavedVersionId = "unsaved"

const emptyChanges = (): VersionHistoryChanges => ({added: 0, removed: 0, modified: 0})
const automaticLabel = (user: VersionHistoryUser) => `Edited by ${user.name}`
/** Checkpoints recorded without an explicit label, including those stored
 * before automatic checkpoints were bounded. */
const isAutomaticCheckpoint = (checkpoint: StoredCheckpoint) =>
  !checkpoint.restoredFrom && !!checkpoint.user && checkpoint.label === automaticLabel(checkpoint.user)
const unknownAuthor: VersionHistoryUser = {clientId: -1, name: "Unknown author", initials: "?", color: safeCssColor(undefined)}
const isEditorOnlyHistoryNode = (node: Node) => isInsideEditorOnlyNode(node instanceof Element ? node : node.parentElement)

/** Collaborative document checkpoints, previews, comments, undo, and redo. */
export class HistoryFeature extends EditorFeature {
  protected handlesCapturedElementInteractions = true
  #checkpoints!: Y.Array<StoredCheckpoint>
  #comments!: Y.Array<StoredComment>
  #versions!: Y.Array<StoredVersion>
  #assets!: Y.Map<string>
  readonly #assetIds = new Map<string, string>()
  readonly #historyOrigin = {source: "domeditor-version-history"}
  #checkpointTimer: ReturnType<typeof setTimeout> | undefined
  #checkpointGeneration = 0
  #checkpointWorking = false
  #checkpointMutations: MutationObserver | undefined
  // When the first authored edit that still awaits a checkpoint arrived.
  #pendingSince: number | undefined
  #lastState: VersionHistoryState | undefined
  #unrecordedStatePosted = false
  // A collaborator may coalesce or prune a checkpoint between preparing and
  // recording a save. Keep it available to this client until then.
  readonly #preparedSaves = new Map<string, StoredCheckpoint>()
  readonly #checkpointAuthors = new Map<number, VersionHistoryUser>()
  #previewCheckpointId: string | null = null
  #previewChanges: VersionHistoryState["preview"] = null
  #previewCurrentSource: string | null = null
  #previewSource: CheckpointSource | null = null
  #previewLabel = ""
  #currentCheckpointId: string | null = null
  #publishingSource: string | null = null
  #restoring = false
  #previewObserver: MutationObserver | undefined
  #previewAttributeNames = new WeakMap<Element, Map<string, string>>()
  #unobserveUndoState: (() => void) | undefined
  #unobserveHistorySelection: (() => void) | undefined
  #endComposition?: () => void
  #undoState: UndoState | undefined
  protected captureListenerTarget = window

  actions = {
    undo: ({}: {type: "undo"}) => {
      this.#finishComposition()
      this.editor.doc.undo()
    },
    redo: ({}: {type: "redo"}) => {
      this.#finishComposition()
      this.editor.doc.redo()
    },
    getVersionHistory: ({}: {type: "getVersionHistory"}) => {
      if(!this.#previewCheckpointId) this.editor.doc.syncFromDOM()
      this.#flushCheckpoint()
      return this.state()
    },
    prepareVersionSave: async ({offline = false}: {type: "prepareVersionSave", offline?: boolean}) => {
      this.editor.doc.syncFromDOM()
      this.#flushCheckpoint()
      const checkpoint = this.#recordPendingCheckpoint()
      this.#preparedSaves.set(checkpoint.id, checkpoint)
      // serializeHTML clones synchronously before bundling offline assets.
      // Capture both snapshots in this action, before another edit can arrive.
      const baseURL = document.baseURI
      const source = await this.editor.serializeHTML(offline)
      const snapshot = this.editor.parser.parseFromString(source, "text/html")
      const loadSnapdom = this.editor.options.loadCanvasSnapdom
      return {checkpointId: checkpoint.id, source: await withDocumentCard(source, snapshot, loadSnapdom && (async signal => {
        const {captureDocumentMiniature} = await import("../document-miniature-capture")
        return captureDocumentMiniature(snapshot, baseURL, loadSnapdom, element => this.editor.addAppendix(element), signal)
      }))}
    },
    recordVersionSave: ({checkpointId}: {type: "recordVersionSave", checkpointId: string}) =>
      this.#recordVersion(checkpointId),
    previewVersionCheckpoint: ({checkpointId}: {type: "previewVersionCheckpoint", checkpointId: string}) => {
      const appliedQueuedChanges = this.#previewCheckpoint(checkpointId)
      const state = this.state()
      this.postState(state)
      return {...state, appliedQueuedChanges}
    },
    clearVersionPreview: ({}: {type: "clearVersionPreview"}) => {
      const appliedQueuedChanges = this.clearPreview()
      const state = this.state()
      this.postState(state)
      return {...state, appliedQueuedChanges}
    },
    revertVersionCheckpoint: ({checkpointId}: {type: "revertVersionCheckpoint", checkpointId: string}) =>
      this.#revertCheckpoint(checkpointId),
    addVersionComment: ({checkpointId, text}: {type: "addVersionComment", checkpointId: string, text: string}) =>
      this.#addComment(checkpointId, text),
  } as const

  /** Explicitly forwarded history commands retain widget capture and native control focus. */
  readonly #forwardedHistory = (event: KeyboardEvent | InputEvent) => {
    const widget = widgetHostForShadowInteraction(event, this.editor.schema)
    if(!widget) return
    const forwarded = this.editor.schema.get(widget)?.propagateEvents ?? []
    // Native history input is the menu/touch counterpart of the forwarded history keys.
    if(!forwarded.includes(event.type) && !(event instanceof InputEvent && forwarded.includes("keydown"))) return
    if(event instanceof KeyboardEvent) this.#historyKey(event)
    else this.#historyInput(event)
  }

  readonly #historyInput = (event: InputEvent) => {
    if(event.defaultPrevented || !["historyUndo", "historyRedo"].includes(event.inputType)) return
    event.preventDefault()
    if(event.inputType === "historyUndo") this.editor.doc.undo()
    else this.editor.doc.redo()
  }

  readonly #historyKey = (ev: KeyboardEvent) => {
    if(ev.defaultPrevented || ev.isComposing) return
    const key = ev.key.toLowerCase()
    if(ev.altKey || ev.getModifierState("AltGraph") || (isOnApple() ? ev.ctrlKey : ev.metaKey)) return
    const isUndo = key === "z" && modifierKeyDown(ev) && !ev.shiftKey
    const isMacRedo = isOnApple() && key === "z" && modifierKeyDown(ev) && ev.shiftKey
    const isWinLinuxRedo = !isOnApple() && modifierKeyDown(ev)
      && (key === "y" && !ev.shiftKey || key === "z" && ev.shiftKey)
    if(isUndo) {
      ev.preventDefault()
      this.#finishComposition()
      this.editor.doc.undo()
    }
    else if(isMacRedo || isWinLinuxRedo) {
      ev.preventDefault()
      this.#finishComposition()
      this.editor.doc.redo()
    }
  }

  // Capture before native defaults and command handlers can mutate live ranges.
  readonly #rememberSelection = (event: Event) => {
    if(isAppendixInteraction(event) || isFormControlInteraction(event)
      || isWidgetShadowInteraction(event, this.editor.schema)) return
    // A replacement editing command can arrive without compositionend.
    if(this.#endComposition && event.type !== "keydown"
      && !(event instanceof InputEvent && (event.isComposing || event.inputType.includes("Composition")))) this.#finishComposition()
    this.editor.doc.updateLocalSelection()
  }

  readonly #finishComposition = () => {
    const end = this.#endComposition
    this.#endComposition = undefined
    end?.()
  }

  captureListeners: DocumentListenerMap = {
    beforeinput: event => { this.#rememberSelection(event); this.#forwardedHistory(event) },
    keydown: event => { this.#rememberSelection(event); this.#forwardedHistory(event) },
    cut: this.#rememberSelection,
    paste: this.#rememberSelection,
    drop: this.#rememberSelection,
  }

  // A hidden page may be discarded before the window of a deferred checkpoint ends.
  readonly #flushHiddenPage = () => {
    this.#finishComposition()
    if(!this.editor.options.reader && !this.#previewCheckpointId) this.#flushCheckpoint()
  }

  passiveListeners: DocumentListenerMap = {
    visibilitychange: () => {
      if(document.visibilityState === "hidden") this.#flushHiddenPage()
    },
  }

  activeListeners: DocumentListenerMap = {
    compositionstart: event => {
      this.#finishComposition()
      if(event.defaultPrevented || this.editor.isEditingLocked || this.editor.features.selection.isCaptureSelection) return
      // Candidate selection can outlast the typing capture window. Keep
      // synchronizing each update while giving the entire IME one undo.
      // Collapsed virtual carets (e.g. a rectangle of cells) acquire
      // their real replacement range later in compositionstart.
      const end = this.#endComposition = this.editor.doc.beginUndoGroup({
        captureInitialSelection: document.getSelection()?.isCollapsed === false,
      })
      queueMicrotask(() => {
        if(event.defaultPrevented && this.#endComposition === end) this.#finishComposition()
      })
    },
    compositionend: this.#finishComposition,
    beforeinput: this.#historyInput,
    keydown: this.#historyKey,
  }

  readonly #handleHistoryChange = () => {
    if(this.#publishingSource !== null) return
    const source = this.#previewCheckpointId ? null : this.#source()
    if(source !== null && this.#sameSource(this.#checkpoints.toArray().at(-1)?.source, source)) {
      // A collaborator may publish the same snapshot before our debounce ends.
      this.#cancelCheckpoint()
      this.#checkpointAuthors.clear()
      this.#pendingSince = undefined
    }
    else if(this.#checkpointWorking) this.#queueCheckpoint()
    this.postState(this.#state(source ?? undefined))
  }

  readonly #handleAssetsChange = (event: Y.YMapEvent<string>) => {
    for(const [id, change] of event.changes.keys) {
      if(typeof change.oldValue === "string") this.#assetIds.delete(change.oldValue)
      const url = this.#assets.get(id)
      if(typeof url === "string") this.#assetIds.set(url, id)
    }
  }

  readonly #handleUndoStateChange = () => {
    const state = {canUndo: this.editor.doc.canUndo, canRedo: this.editor.doc.canRedo}
    if(this.#undoState?.canUndo === state.canUndo && this.#undoState.canRedo === state.canRedo) return
    this.#undoState = state
    this.editor.postUndoState(state)
  }

  readonly #handleTransaction = (transaction: Y.Transaction) => {
    if(!this.editor.doc.isDocumentTransaction(transaction) || this.#restoring) return
    const authors = this.editor.doc.documentChangeAuthors(transaction)
    if(!authors) return
    for(const [clientId, value] of authors) this.#checkpointAuthors.set(clientId, this.#user(clientId, value))
    if(!authors.length) this.#checkpointAuthors.set(unknownAuthor.clientId, unknownAuthor)
    const unrecorded = this.#pendingSince !== undefined
    this.#pendingSince ??= Date.now()
    if(this.#previewCheckpointId) return
    if(!unrecorded && this.#publishingSource === null) this.#postUnrecordedState()
    // Document transactions can arrive for every small DOM mutation. Keep the
    // edit path cheap and serialize only for a due checkpoint or a state boundary.
    this.#queueCheckpoint()
  }

  enable() {
    if(this.isEnabled) return
    // Reader edits use the same local undo groups, selection bookmarks and
    // IME handling, without publishing authoring checkpoints or versions.
    if(this.editor.options.reader) {
      super.enable()
      window.addEventListener("blur", this.#finishComposition)
      return
    }
    this.#checkpoints = this.editor.doc.doc.getArray<StoredCheckpoint>("version-history")
    this.#comments = this.editor.doc.doc.getArray<StoredComment>("version-history-comments")
    this.#versions = this.editor.doc.doc.getArray<StoredVersion>("version-history-saves")
    this.#assets = this.editor.doc.doc.getMap<string>("version-history-assets")
    this.#assets.forEach((url, id) => this.#assetIds.set(url, id))
    this.#assets.observe(this.#handleAssetsChange)
    super.enable()
    this.#unobserveUndoState = this.editor.doc.observeHistoryState(this.#handleUndoStateChange)
    this.#unobserveHistorySelection = this.editor.doc.observeHistorySelection(() => this.editor.features.selection.revealSelection())
    this.#handleUndoStateChange()
    this.#checkpoints.observe(this.#handleHistoryChange)
    this.#comments.observe(this.#handleHistoryChange)
    this.#versions.observe(this.#handleHistoryChange)
    this.editor.doc.doc.on("afterTransaction", this.#handleTransaction)
    window.addEventListener("pagehide", this.#flushHiddenPage)
    window.addEventListener("blur", this.#finishComposition)
    if(this.#checkpoints.length === 0) this.#recordCheckpoint("Document created")
    else {
      this.#synchronizeCurrentCheckpoint()
      if(!this.#currentCheckpointId) this.#currentCheckpointId = this.#checkpoints.toArray().at(-1)?.id ?? null
      this.postState()
    }
  }

  disable() {
    if(!this.isEnabled) return
    this.#finishComposition()
    window.removeEventListener("blur", this.#finishComposition)
    if(this.editor.options.reader) return super.disable()
    this.#cancelCheckpoint()
    this.#unobserveUndoState?.()
    this.#unobserveUndoState = undefined
    this.#unobserveHistorySelection?.()
    this.#unobserveHistorySelection = undefined
    this.#undoState = undefined
    this.#checkpoints.unobserve(this.#handleHistoryChange)
    this.#comments.unobserve(this.#handleHistoryChange)
    this.#versions.unobserve(this.#handleHistoryChange)
    this.#assets.unobserve(this.#handleAssetsChange)
    this.#assetIds.clear()
    this.editor.doc.doc.off("afterTransaction", this.#handleTransaction)
    window.removeEventListener("pagehide", this.#flushHiddenPage)
    this.clearPreview()
    this.#checkpointAuthors.clear()
    this.#pendingSince = undefined
    this.#lastState = undefined
    this.#unrecordedStatePosted = false
    this.#preparedSaves.clear()
    this.#currentCheckpointId = null
    super.disable()
  }

  state(): VersionHistoryState {
    return this.#state()
  }

  #state(sourceSnapshot?: string, checkpointDiff?: {
    beforeSource: CheckpointSource
    afterSource: CheckpointSource
    changes: VersionHistoryChanges
  }): VersionHistoryState {
    const source = this.#previewCurrentSource ?? sourceSnapshot ?? this.#source()
    this.#synchronizeCurrentCheckpoint(source)
    const comments = this.#comments.toArray()
      .map(comment => ({...comment, user: {...comment.user}}))
      .sort((left, right) => left.timestamp - right.timestamp || left.id.localeCompare(right.id))
    const commentCounts = new Map<string, number>()
    comments.forEach(comment => commentCounts.set(comment.checkpointId, (commentCounts.get(comment.checkpointId) ?? 0) + 1))
    const checkpoints = this.#checkpoints.toArray()
      .map(({source: _source, restoredFrom: _restoredFrom, startedAt: _startedAt, ...checkpoint}) => ({
        ...checkpoint,
        user: {...checkpoint.user},
        changes: {...checkpoint.changes},
        commentCount: commentCounts.get(checkpoint.id) ?? 0,
      }))
      .reverse()
    if(!checkpoints.some(checkpoint => checkpoint.id === this.#currentCheckpointId)) {
      this.#currentCheckpointId = checkpoints[0]?.id ?? null
    }
    const saved = this.#versions.toArray().sort((left, right) => left.timestamp - right.timestamp)
    const pending = this.#pendingCheckpoints()
    const versions = saved.map(({source: versionSource, restoredFrom: _restoredFrom, startedAt: _startedAt, ...version}) => ({
      ...version,
      user: {...version.user},
      changes: {...version.changes},
      checkpointIds: [...version.checkpointIds].reverse(),
      commentCount: commentCounts.get(version.id) ?? 0,
      isUnsaved: false,
      isCurrent: this.#sameSource(versionSource, source),
    })).reverse()
    if(!saved.length || pending.length || !this.#sameSource(saved.at(-1)!.source, source)) {
      const unsaved = this.#unsavedCheckpoint(source, pending)
      const diffSource = saved.at(-1)?.source ?? this.#checkpoints.toArray()[0]?.source ?? source
      const changes = checkpointDiff && this.#sameSource(checkpointDiff.beforeSource, diffSource)
        && this.#sameSource(checkpointDiff.afterSource, unsaved.source)
        ? {...checkpointDiff.changes} : this.#diff(diffSource, unsaved.source)
      versions.unshift({
        id: unsavedVersionId,
        timestamp: unsaved.timestamp,
        label: "Unsaved changes",
        user: unsaved.user,
        changes,
        checkpointIds: [
          ...pending.filter(checkpoint => checkpoint.id === unsaved.id),
          ...pending.filter(checkpoint => checkpoint.id !== unsaved.id),
        ].map(checkpoint => checkpoint.id),
        commentCount: 0,
        isUnsaved: true,
        isCurrent: this.#sameSource(unsaved.source, source),
      })
    }
    return this.#lastState = {
      checkpoints,
      versions,
      comments,
      preview: this.#previewChanges ? {...this.#previewChanges} : null,
      currentCheckpointId: this.#currentCheckpointId,
      currentUserId: this.editor.doc.awareness.clientID,
    }
  }

  postState(state = this.state()) {
    this.#unrecordedStatePosted = false
    if(this.isEnabled) this.editor.postHistoryState(state)
  }

  /** Edits await a checkpoint that is not due yet. Without serializing the
   * document, all that is known is that it left every recorded entry. */
  #postUnrecordedState() {
    const state = this.#lastState
    if(!state || state.preview) return
    this.postState({
      ...state,
      versions: state.versions.map(version => ({...version, isCurrent: version.isUnsaved})),
      currentCheckpointId: null,
    })
    this.#unrecordedStatePosted = true
  }

  clearPreview() {
    this.#previewObserver?.disconnect()
    const wasPreviewing = this.#previewCheckpointId !== null
    this.#previewCheckpointId = null
    this.#previewChanges = null
    this.#previewCurrentSource = null
    this.#previewSource = null
    this.#previewLabel = ""
    if(!wasPreviewing) return false
    this.#restoring = true
    let appliedQueuedChanges = false
    try {
      appliedQueuedChanges = this.editor.doc.resumeDOMSync()
    }
    finally {
      this.#restoring = false
      this.editor.unlockEditing(this)
    }
    if(appliedQueuedChanges) this.#recordPendingCheckpoint("Collaborative changes")
    return appliedQueuedChanges
  }

  allowsActionDuringPreview(type: string) {
    return !this.#previewCheckpointId || [
      "getVersionHistory",
      "previewVersionCheckpoint",
      "clearVersionPreview",
      "revertVersionCheckpoint",
      "recordVersionSave",
    ].includes(type)
  }

  #queueCheckpoint(delay = checkpointDelay) {
    this.#cancelCheckpoint()
    this.#checkpointTimer = setTimeout(() => {
      this.#checkpointTimer = undefined
      // A pause before the checkpoint is due costs neither a serialization
      // nor a shared update. Any edit until then restarts the debounce.
      const wait = this.#checkpointDueAt() - Date.now()
      if(wait > 0) {
        this.#queueCheckpoint(wait)
        return
      }
      const source = this.#source()
      if(source.length < deferredCheckpointSize) this.#recordPendingCheckpoint(undefined, {source})
      else {
        const generation = this.#checkpointGeneration
        this.#checkpointWorking = true
        void this.#recordDeferredCheckpoint(source, generation).finally(() => {
          if(generation === this.#checkpointGeneration) this.#checkpointWorking = false
        })
      }
    }, delay)
  }

  /** The end of the window of the run that the pending automatic checkpoint
   * continues, or else of the run that its first edit started. */
  #checkpointDueAt() {
    const {startedAt} = this.#retentionPlan(this.#pendingAuthor(), true)
    return (startedAt ?? this.#pendingSince ?? 0) + checkpointCoalescingWindow
  }

  #cancelCheckpoint() {
    if(this.#checkpointTimer !== undefined) clearTimeout(this.#checkpointTimer)
    this.#checkpointTimer = undefined
    this.#checkpointGeneration++
    this.#checkpointWorking = false
    this.#checkpointMutations?.disconnect()
    this.#checkpointMutations = undefined
  }

  #flushCheckpoint() {
    if(this.#checkpointTimer === undefined && !this.#checkpointWorking) return
    this.#cancelCheckpoint()
    this.#recordPendingCheckpoint()
  }

  async #recordDeferredCheckpoint(source: string, generation: number) {
    // Started in the task that captured the source, so that every later DOM
    // mutation is recorded, with or without a collaboration notification.
    let mutated = false as boolean
    const mutations = this.#checkpointMutations = this.#observeDocument(() => { mutated = true })
    try {
      const {base} = this.#retentionPlan(this.#pendingAuthor(), true)
      const previousSource = base?.source ?? source
      const diffSource = this.#versions.toArray().at(-1)?.source ?? this.#checkpoints.toArray()[0]?.source ?? source
      const changes = await this.#deferredDiff(previousSource, source, generation)
      if(!changes) return
      const stateChanges = this.#sameSource(diffSource, previousSource) ? changes : await this.#deferredDiff(diffSource, source, generation)
      if(!stateChanges || generation !== this.#checkpointGeneration) return
      // Direct DOM and template edits can precede collaboration notifications.
      // Publish only if the captured source is still the authored document.
      // Authored transactions advance the generation, so serialize again
      // only when the DOM itself changed since the capture.
      if((mutated || mutations.takeRecords().length > 0) && this.#source() !== source) {
        this.#queueCheckpoint()
        return
      }
      this.#recordPendingCheckpoint(undefined, {source, changes, changesBase: base?.source,
        stateDiff: {beforeSource: diffSource, afterSource: source, changes: stateChanges}})
    }
    finally {
      mutations.disconnect()
      if(this.#checkpointMutations === mutations) this.#checkpointMutations = undefined
    }
  }

  /** Observes the document and every template fragment, which collaboration
   * may not have been notified about yet. */
  #observeDocument(callback: MutationCallback = () => {}) {
    const observer = new MutationObserver(callback)
    const observationOptions: MutationObserverInit = {
      subtree: true, childList: true, characterData: true, attributes: true,
    }
    const roots: ParentNode[] = [document]
    for(let index = 0; index < roots.length; index++) {
      observer.observe(roots[index] as Node, observationOptions)
      roots[index].querySelectorAll("template").forEach(template => {
        if("content" in template) roots.push(template.content)
      })
    }
    return observer
  }

  /** Ids that a saved version, comment, restore, pending save, or the open
   * preview refers to. Their checkpoints are neither replaced nor pruned. */
  #referencedCheckpointIds() {
    const ids = new Set(this.#preparedSaves.keys())
    if(this.#previewCheckpointId) ids.add(this.#previewCheckpointId)
    for(const version of this.#versions.toArray()) version.checkpointIds.forEach(id => ids.add(id))
    for(const comment of this.#comments.toArray()) ids.add(comment.checkpointId)
    for(const checkpoint of this.#checkpoints.toArray()) if(checkpoint.restoredFrom) ids.add(checkpoint.restoredFrom)
    return ids
  }

  /** Decides which stored checkpoints a new one supersedes: the same author's
   * newest automatic checkpoint within the coalescing window, and the oldest
   * automatic checkpoints beyond the cap. `base` precedes the new checkpoint. */
  #retentionPlan(user: VersionHistoryUser, automatic: boolean, restoredFrom?: string) {
    const stored = this.#checkpoints.toArray()
    const referenced = this.#referencedCheckpointIds()
    if(restoredFrom) referenced.add(restoredFrom)
    // The first checkpoint is the baseline of unsaved changes and of the first save.
    const disposable = stored.filter((checkpoint, index) =>
      index > 0 && isAutomaticCheckpoint(checkpoint) && !referenced.has(checkpoint.id))
    const newest = stored.at(-1)
    const startedAt = newest?.startedAt ?? newest?.timestamp ?? 0
    const age = Date.now() - startedAt
    const replaced = automatic && newest && disposable.at(-1) === newest
      && newest.user.clientId === user.clientId && newest.user.name === user.name
      && age >= 0 && age < checkpointCoalescingWindow ? newest : undefined
    const candidates = disposable.filter(checkpoint => checkpoint !== replaced)
    const excess = candidates.length + (automatic ? 1 : 0) - maxAutomaticCheckpoints
    const removed = new Set(candidates.filter(checkpoint => checkpoint.id !== this.#currentCheckpointId)
      .slice(0, Math.max(0, excess)).map(checkpoint => checkpoint.id))
    if(replaced) removed.add(replaced.id)
    return {base: replaced ? stored.at(-2) : newest, removed, startedAt: replaced ? startedAt : undefined}
  }

  #recordPendingCheckpoint(label?: string, prepared?: PreparedCheckpoint) {
    const user = this.#pendingAuthor()
    this.#checkpointAuthors.clear()
    this.#pendingSince = undefined
    return this.#recordCheckpoint(label, prepared, user)
  }

  #recordCheckpoint(label?: string, prepared?: PreparedCheckpoint, user = this.#localUser()) {
    const source = prepared?.source ?? this.#source()
    const matchingCheckpoint = this.#checkpoints.toArray().at(-1)
    if(matchingCheckpoint && this.#sameSource(matchingCheckpoint.source, source)) {
      const previousCheckpointId = this.#currentCheckpointId
      this.#currentCheckpointId = matchingCheckpoint.id
      if(previousCheckpointId !== matchingCheckpoint.id || this.#unrecordedStatePosted) this.postState(this.#state(source))
      return matchingCheckpoint
    }
    const {base, removed, startedAt} = this.#retentionPlan(user, label === undefined, prepared?.restoredFrom)
    // A coalesced checkpoint counts its changes from the checkpoint before
    // the one it replaces, so the replaced edits stay accounted for.
    const changes = prepared?.changes && prepared.changesBase === base?.source ? prepared.changes
      : base ? this.#diff(base.source, source) : emptyChanges()
    const assets = new Map<string, string>()
    const checkpoint: StoredCheckpoint = {
      id: this.#id("checkpoint"),
      timestamp: Date.now(),
      label: label ?? automaticLabel(user),
      user,
      changes,
      source: this.#packSource(source, assets),
      ...(prepared?.restoredFrom ? {restoredFrom: prepared.restoredFrom} : {}),
      ...(startedAt !== undefined ? {startedAt} : {}),
    }
    this.#currentCheckpointId = checkpoint.id
    // Yjs observers may synchronously apply another authored DOM change while
    // this checkpoint is being published. Keep the source snapshot only when
    // the live DOM stayed still throughout that notification.
    const observer = this.#observeDocument()
    const previousPublishingSource = this.#publishingSource
    this.#publishingSource = source
    let sourceChangedDuringPublication = false
    let committed = false
    try {
      this.editor.doc.doc.transact(() => {
        assets.forEach((url, id) => { if(!this.#assets.has(id)) this.#assets.set(id, url) })
        // Deleting superseded snapshots in the same transaction lets Yjs
        // collect their HTML. Resolve their positions only now.
        const stored = removed.size ? this.#checkpoints.toArray() : []
        for(let index = stored.length - 1; index >= 0; index--) {
          if(removed.has(stored[index].id)) this.#checkpoints.delete(index)
        }
        this.#checkpoints.push([checkpoint])
      }, this.#historyOrigin)
      committed = true
    }
    finally {
      sourceChangedDuringPublication = observer.takeRecords().length > 0
      observer.disconnect()
      let publicationSource = source
      try {
        // Serialized before the publication ends, so that the edit it flushes
        // is reported with this checkpoint's state.
        if(committed && sourceChangedDuringPublication) publicationSource = this.#source()
      }
      finally { this.#publishingSource = previousPublishingSource }
      if(committed) {
        this.postState(this.#state(publicationSource, prepared?.stateDiff ?? {
          beforeSource: base?.source ?? source,
          afterSource: source,
          changes,
        }))
      }
    }
    return checkpoint
  }

  #recordVersion(checkpointId: string) {
    const checkpoints = this.#checkpoints.toArray()
    const stored = checkpoints.find(checkpoint => checkpoint.id === checkpointId)
    const prepared = stored ?? this.#preparedSaves.get(checkpointId)
    if(!prepared) throw new Error("That save is no longer available")
    const {startedAt: _startedAt, ...checkpoint} = prepared
    const assigned = new Set(this.#versions.toArray().flatMap(version => version.checkpointIds))
    const previous = this.#versions.toArray().at(-1)
    const version: StoredVersion = {
      ...checkpoint,
      id: this.#id("version"),
      timestamp: Date.now(),
      label: "Saved version",
      user: this.#localUser(),
      changes: this.#diff(previous?.source ?? checkpoints[0].source, checkpoint.source),
      // A checkpoint that a collaborator removed after it was prepared still
      // closes the changes recorded up to its time.
      checkpointIds: (stored ? checkpoints.slice(0, checkpoints.indexOf(stored) + 1)
        : checkpoints.filter(entry => entry.timestamp <= checkpoint.timestamp))
        .filter(entry => !assigned.has(entry.id)).map(entry => entry.id),
    }
    this.editor.doc.doc.transact(() => this.#versions.push([version]), this.#historyOrigin)
    this.#preparedSaves.delete(checkpointId)
    return this.state()
  }

  #addComment(checkpointId: string, value: string) {
    this.#flushCheckpoint()
    if(!this.#checkpoint(checkpointId)) throw new Error("That version is no longer available")
    const text = value.trim()
    if(!text) throw new TypeError("Enter a comment before adding it")
    if(text.length > 2000) throw new TypeError("History comments cannot exceed 2000 characters")
    const comment: StoredComment = {
      id: this.#id("comment"),
      checkpointId,
      timestamp: Date.now(),
      text,
      user: this.#localUser(),
    }
    this.editor.doc.doc.transact(() => this.#comments.push([comment]), this.#historyOrigin)
    const state = this.state()
    this.postState(state)
    return state
  }

  #revertCheckpoint(checkpointId: string) {
    if(!this.#previewCheckpointId) this.editor.doc.syncFromDOM()
    this.#flushCheckpoint()
    const checkpoint = this.#checkpoint(checkpointId)
    if(!checkpoint) throw new Error("That version is no longer available")
    const source = this.#sourceHTML(checkpoint.source)
    this.clearPreview()
    if(this.#sameSource(checkpoint.source, this.#source())) {
      const state = this.state()
      this.postState(state)
      return state
    }
    this.#restoring = true
    this.editor.doc.stopCapturing()
    this.editor.doc.stopObserve()
    try {
      this.#applySource(source)
      this.editor.doc.clearSelection()
      this.editor.doc.syncFromDOM()
    }
    finally {
      this.editor.doc.startObserve()
      this.editor.doc.stopCapturing()
      this.#restoring = false
    }
    this.#recordCheckpoint(`Restored ${checkpoint.label}`, {source: this.#source(), restoredFrom: checkpointId})
    const state = this.state()
    this.postState(state)
    return state
  }

  /** Checkpoints hold the authored document without the runtime assets
   * added for detached copies, which the live editor must not load. */
  #source() {
    return this.editor.historyMediaHTML(this.editor.toHTML(false, false))
  }

  #packSource(source: string, newAssets?: Map<string, string>): CheckpointSource {
    const parts: string[] = [], assets: PackedSource["assets"] = []
    let end = 0, offset = 0
    for(const match of inlineMediaHTML(source)) {
      if(match.url.length < historyAssetMinimumLength) continue
      let id = this.#assetIds.get(match.url)
      if(!id && newAssets) {
        // Detach the retained URL from the original full HTML string.
        const serialized = JSON.stringify(match.url)
        id = toHexString(digest(assetEncoder.encode(serialized)))
        if(!newAssets.has(id)) newAssets.set(id, JSON.parse(serialized))
      }
      if(!id) continue
      const part = source.slice(end, match.offset)
      parts.push(part)
      offset += part.length
      assets.push({offset, id})
      end = match.offset + match.url.length
    }
    if(!assets.length) return source
    parts.push(source.slice(end))
    return {html: parts.join(""), assets}
  }

  #assetURL(id: string) {
    const url = this.#assets.get(id)
    if(typeof url !== "string") throw new Error("Version history media is missing")
    return url
  }

  #sameSource(left: CheckpointSource | undefined, right: CheckpointSource): boolean {
    if(left === right) return true
    if(left === undefined || typeof left === "string" && typeof right === "string") return false
    if(typeof left === "string") return this.#sameSource(right, left)
    if(typeof right !== "string") return left.html === right.html && left.assets.length === right.assets.length
      && left.assets.every(({offset, id}, index) => offset === right.assets[index].offset && id === right.assets[index].id)
    let start = 0, position = 0
    for(const {offset, id} of left.assets) {
      const url = this.#assets.get(id)
      if(typeof url !== "string" || !right.startsWith(left.html.slice(start, offset), position)
        || !right.startsWith(url, position + offset - start)) return false
      position += offset - start + url.length
      start = offset
    }
    const tail = left.html.slice(start)
    return position + tail.length === right.length && right.endsWith(tail)
  }

  #sourceHTML(source: CheckpointSource, forDiff = false) {
    // Escape literal occurrences of the marker in both inputs so authored
    // text or attributes cannot compare equal to a generated asset reference.
    const part = (value: string) => forDiff ? value.replaceAll(historyAssetPrefix, historyAssetPrefix + "literal,") : value
    if(typeof source === "string") return part(source)
    let start = 0
    const parts = source.assets.map(({offset, id}) => {
      const prefix = part(source.html.slice(start, offset))
      start = offset
      return prefix + (forDiff ? historyAssetPrefix + id : this.#assetURL(id))
    })
    parts.push(part(source.html.slice(start)))
    return parts.join("")
  }

  #diffHTML(source: CheckpointSource) {
    return this.#sourceHTML(typeof source === "string" ? this.#packSource(source) : source, true)
  }

  #applySource(source: string) {
    const restored = new DOMParser().parseFromString(source, "text/html")
    this.editor.restoreMediaURLs(restored)
    this.#replaceAttributes(document.documentElement, restored.documentElement)
    this.#replaceAttributes(document.body, restored.body)
    document.body.replaceChildren(...Array.from(restored.body.childNodes, node => document.importNode(node, true)))
    const editorHeadNodes = Array.from(document.head.childNodes).filter(isEditorOnlyNode)
    document.head.replaceChildren(...editorHeadNodes)
    document.head.append(...Array.from(restored.head.childNodes, node => document.importNode(node, true)))
    hydrateWidgetGroupings(document)
  }

  #replaceAttributes(target: Element, source: Element) {
    const internalClasses = Array.from(target.classList).filter(isEditorOwnedClass)
    for(const attribute of Array.from(target.attributes)) {
      if(this.editor.ignoreAttrs.some(name => name.toLowerCase() === attribute.name.toLowerCase())
        || isEditorOwnedAttribute(target, attribute.name)) continue
      target.removeAttribute(attribute.name)
    }
    for(const attribute of Array.from(source.attributes)) {
      if(this.editor.ignoreAttrs.some(name => name.toLowerCase() === attribute.name.toLowerCase())
        || isEditorOwnedAttribute(source, attribute.name)) continue
      if(attribute.name.toLowerCase() !== "class") target.setAttribute(attribute.name, attribute.value)
    }
    const authoredClasses = authoredClassValue(source.getAttribute("class")).split(" ").filter(Boolean)
    const classNames = Array.from(new Set([...authoredClasses, ...internalClasses]))
    if(classNames.length) target.setAttribute("class", classNames.join(" "))
    else target.removeAttribute("class")
  }

  #previewCheckpoint(checkpointId: string) {
    if(!this.#previewCheckpointId) {
      if(this.editor.isEditingLocked && !this.editor.hasEditingLock(this)) {
        throw new Error("Finish the pending document review before previewing a version")
      }
      this.editor.doc.syncFromDOM()
      this.#flushCheckpoint()
    }
    const checkpoint = this.#checkpoint(checkpointId)
    if(!checkpoint) throw new Error("That version is no longer available")
    const source = this.#sourceHTML(checkpoint.source)
    if(!this.#previewCheckpointId) {
      this.#previewCurrentSource = this.#source()
      this.editor.doc.pauseDOMSync()
      this.editor.lockEditing(this, {keepEditingMode: true})
    }
    this.#previewObserver?.disconnect()
    this.#previewCheckpointId = checkpointId
    this.#previewSource = checkpoint.source
    this.#previewLabel = checkpoint.label
    this.#applySource(source)
    const changes = this.#diff(checkpoint.source, this.#previewCurrentSource!)
    this.#previewChanges = {
      checkpointId,
      ...changes,
      isCurrent: changes.added === 0 && changes.removed === 0 && changes.modified === 0,
    }
    this.#observePreview()
    return false
  }

  #checkpoint(checkpointId: string) {
    if(checkpointId === unsavedVersionId) {
      const source = this.#previewCheckpointId === unsavedVersionId ? this.#previewSource : null
      return {source: source ?? this.#unsavedCheckpoint().source, id: unsavedVersionId, label: "Unsaved changes"}
    }
    return this.#versions.toArray().find(version => version.id === checkpointId)
      ?? this.#checkpoints.toArray().find(checkpoint => checkpoint.id === checkpointId)
      // A collaborator may coalesce or prune the checkpoint shown in the preview.
      ?? (checkpointId === this.#previewCheckpointId && this.#previewSource !== null
        ? {source: this.#previewSource, id: checkpointId, label: this.#previewLabel} : undefined)
  }

  #pendingCheckpoints() {
    const assigned = new Set(this.#versions.toArray().flatMap(version => version.checkpointIds))
    return this.#checkpoints.toArray().filter(checkpoint => !assigned.has(checkpoint.id)).reverse()
  }

  #unsavedCheckpoint(source = this.#previewCurrentSource ?? this.#source(), pending = this.#pendingCheckpoints()) {
    const latest = pending[0]
    // Restoring a version is a history event, but must not replace the unsaved
    // edits that the user may want to recover through their version card.
    if(latest?.restoredFrom && this.#sameSource(latest.source, source)) {
      return pending.find(checkpoint => !checkpoint.restoredFrom) ?? latest
    }
    return latest && this.#sameSource(latest.source, source) ? latest : {
      id: unsavedVersionId, source, label: "Unsaved changes", timestamp: latest?.timestamp ?? Date.now(),
      user: this.#pendingAuthor(),
    }
  }

  /** MutationObserver is the boundary for native, widget, and direct DOM edits.
   * Roll back the actual records so preview nodes and widget instances survive. */
  #observePreview() {
    this.#previewObserver ??= new MutationObserver(records => {
      records.push(...this.#previewObserver!.takeRecords())
      const checkpoint = this.#previewCheckpointId && this.#checkpoint(this.#previewCheckpointId)
      if(!checkpoint || this.#sameSource(checkpoint.source, this.#source())) return
      this.#previewObserver!.disconnect()
      try {
        for(const record of records.reverse()) {
          if(isEditorOnlyHistoryNode(record.target)) continue
          if(record.type === "attributes") {
            const target = record.target as Element
            const name = record.attributeName!
            if(this.editor.ignoreAttrs.includes(name) || isAuthoredContentEditableMutation(record, this.editor.features.widget.isWidget) === false) continue
            if(name === "class") {
              const markers = Array.from(target.classList).filter(isEditorOwnedClass)
              const authored = authoredClassValue(record.oldValue).split(" ").filter(Boolean)
              const value = [...authored, ...markers].join(" ")
              if(value) target.setAttribute("class", value)
              else target.removeAttribute("class")
              continue
            }
            if(record.oldValue === null) target.removeAttributeNS(record.attributeNamespace, name)
            else {
              const qualifiedName = this.#previewAttributeNames.get(target)?.get(`${record.attributeNamespace ?? ""}:${name}`) ?? name
              target.setAttributeNS(record.attributeNamespace, qualifiedName, record.oldValue)
            }
          }
          else if(record.type === "characterData") record.target.nodeValue = record.oldValue
          else {
            for(const node of record.addedNodes) {
              if(!isEditorOnlyHistoryNode(node) && node.parentNode === record.target) record.target.removeChild(node)
            }
            const next = record.nextSibling?.parentNode === record.target ? record.nextSibling : null
            for(const node of record.removedNodes) {
              if(!isEditorOnlyHistoryNode(node)) record.target.insertBefore(node, next)
            }
          }
        }
      }
      finally { this.#observePreview() }
    })
    const options = {subtree: true, childList: true, characterData: true, characterDataOldValue: true,
      attributes: true, attributeOldValue: true}
    this.#previewObserver.observe(document.documentElement, options)
    const roots: ParentNode[] = [document]
    for(let index = 0; index < roots.length; index++) {
      for(const element of roots[index].querySelectorAll("*")) {
        this.#previewAttributeNames.set(element, new Map(Array.from(element.attributes, attribute =>
          [`${attribute.namespaceURI ?? ""}:${attribute.localName}`, attribute.name],
        )))
      }
      for(const template of roots[index].querySelectorAll("template")) {
        this.#previewObserver.observe(template.content, options)
        roots.push(template.content)
      }
    }
  }

  #synchronizeCurrentCheckpoint(sourceSnapshot?: string) {
    if(this.#previewCheckpointId) return null
    const source = sourceSnapshot ?? this.#source()
    const checkpoints = this.#checkpoints.toArray()
    let checkpointId: string | null = null
    for(let index = checkpoints.length - 1; index >= 0; index--) {
      if(this.#sameSource(checkpoints[index].source, source)) {
        checkpointId = checkpoints[index].id
        break
      }
    }
    if(checkpointId) this.#currentCheckpointId = checkpointId
    return checkpointId
  }

  #pendingAuthor() {
    const authors = Array.from(this.#checkpointAuthors.values())
    if(authors.length < 2) return authors[0] ?? unknownAuthor
    const name = authors.sort((a, b) => a.clientId - b.clientId).map(user => user.name).join(", ")
    return {clientId: -2, name, initials: "…", color: unknownAuthor.color}
  }

  #localUser(): VersionHistoryUser {
    const {awareness} = this.editor.doc
    return this.#user(awareness.clientID, awareness.getLocalState()?.user)
  }

  #user(clientId: number, value: unknown): VersionHistoryUser {
    return {clientId, ...collaborationUserIdentity(clientId, value)}
  }

  #id(kind: string) {
    return globalThis.crypto?.randomUUID?.()
      ?? `${kind}-${this.editor.doc.doc.clientID.toString(36)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  }

  #diff(beforeSource: CheckpointSource, afterSource: CheckpointSource) {
    if(this.#sameSource(beforeSource, afterSource)) return emptyChanges()
    const parser = new DOMParser()
    const before = parser.parseFromString(this.#diffHTML(beforeSource), "text/html")
    const after = parser.parseFromString(this.#diffHTML(afterSource), "text/html")
    const changes = emptyChanges()
    if(this.#attributeSignature(before.documentElement) !== this.#attributeSignature(after.documentElement)) changes.modified++
    for(const _ of this.#diffElement(before.head, after.head, changes)) {}
    for(const _ of this.#diffElement(before.body, after.body, changes)) {}
    return changes
  }

  async #deferredDiff(beforeSource: CheckpointSource, afterSource: CheckpointSource, generation: number) {
    if(generation !== this.#checkpointGeneration) return null
    if(this.#sameSource(beforeSource, afterSource)) return emptyChanges()
    const yieldTask = () => new Promise<void>(resolve => setTimeout(resolve, 0))
    const parser = new DOMParser()
    await yieldTask()
    if(generation !== this.#checkpointGeneration) return null
    const before = parser.parseFromString(this.#diffHTML(beforeSource), "text/html")
    await yieldTask()
    if(generation !== this.#checkpointGeneration) return null
    const after = parser.parseFromString(this.#diffHTML(afterSource), "text/html")
    await yieldTask()
    if(generation !== this.#checkpointGeneration) return null
    const changes = emptyChanges()
    if(this.#attributeSignature(before.documentElement) !== this.#attributeSignature(after.documentElement)) changes.modified++
    let deadline = performance.now() + 4
    for(const [previous, current] of [[before.head, after.head], [before.body, after.body]]) {
      for(const _ of this.#diffElement(previous, current, changes, false)) {
        if(performance.now() < deadline) continue
        await yieldTask()
        if(generation !== this.#checkpointGeneration) return null
        deadline = performance.now() + 4
      }
    }
    return changes
  }

  *#diffElement(before: Element, after: Element, changes: VersionHistoryChanges, compareSubtrees = true): Generator<void> {
    yield
    // Native subtree equality is useful for synchronous commands. Background
    // work compares only leaves at once, keeping large equal branches yieldable.
    if((compareSubtrees || !before.childElementCount && !after.childElementCount) && before.isEqualNode(after)) return
    if(this.#attributeSignature(before) !== this.#attributeSignature(after)) {
      changes.modified++
    }
    const beforeChildren = this.#authoredChildren(before)
    const afterChildren = this.#authoredChildren(after)
    const sharedLength = Math.min(beforeChildren.length, afterChildren.length)
    for(let index = 0; index < sharedLength; index++) {
      const previous = beforeChildren[index]
      const current = afterChildren[index]
      if(previous.nodeType !== current.nodeType
        || previous instanceof Element && current instanceof Element
          && (previous.localName !== current.localName || previous.namespaceURI !== current.namespaceURI)) {
        changes.removed++
        changes.added++
        continue
      }
      if(previous instanceof Element && current instanceof Element) {
        yield* this.#diffElement(previous, current, changes, compareSubtrees)
      }
      else if(previous.textContent !== current.textContent) {
        changes.modified++
      }
    }
    changes.added += afterChildren.length - sharedLength
    if(beforeChildren.length > sharedLength) {
      changes.removed += beforeChildren.length - sharedLength
    }
  }

  #authoredChildren(element: Element) {
    return Array.from(element.childNodes).filter(node => {
      if(node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.TEXT_NODE && node.nodeType !== Node.COMMENT_NODE) {
        return false
      }
      return !isEditorOnlyHistoryNode(node)
    })
  }

  #attributeSignature(element: Element) {
    return Array.from(element.attributes)
      .flatMap(attribute => {
        if(this.editor.ignoreAttrs.some(name => name.toLowerCase() === attribute.name.toLowerCase())
          || attribute.namespaceURI === null && isEditorOwnedAttribute(element, attribute.name, this.editor.features.widget.isWidget)) return []
        if(attribute.name.toLowerCase() !== "class") return [[attribute.name, attribute.value] as const]
        const className = authoredClassValue(attribute.value)
        return className ? [[attribute.name, className] as const] : []
      })
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([name, value]) => `${name}=${value}`)
      .join("\u0000")
  }

}
