import {widgetGroupingRevision} from "./widget-grouping-dom"
import {resolveGroupingRevision} from "./widget-grouping.js"
import * as Y from "yjs"
import {messageSync, WebsocketProvider} from "y-websocket"
import {WidgetDataStorage, type WidgetDataPersistenceState} from "./widget-data-storage"
import {effectiveDistribution} from "./distribution-dom"
import {isScopedWidgetDataBlock, isScopedWidgetDataType, scopedWidgetDataBlocks, widgetDataScope, type WidgetDataScope} from "../../widget/widget-data-block.js"

export type WidgetDataMode = WidgetDataScope
export type WidgetDataRequest = {document: string, widget: string, mode: WidgetDataMode, format: "json", documentRoom?: string, groupingRevision?: string}
export type WidgetDataConnection = {
  doc: Y.Doc
  /** Public, opaque response-scope identity; never an authorization token. */
  scopeId?: string
  /** Opaque player key, shared across this widget's scopes. */
  participantId?: string
  /** Group assignment order, when known to the resolver. */
  members?: readonly string[]
  ready?: Promise<void>
  observePersistence?: (listener: (state: WidgetDataPersistenceState) => void) => () => void
  /** Release the connection, not necessarily its persisted document. */
  destroy?: () => void
}
export type WidgetDataOptions = {
  /** Override the persistence identity; defaults to the authored HTML document's ID. */
  documentId?: string
  /** Offline identity only. Network identities are resolved by the server. */
  userId?: string
  resolve?: (request: WidgetDataRequest) => WidgetDataConnection | Promise<WidgetDataConnection>
}

type Value = null | boolean | number | string | Value[] | {[key: string]: Value}
const object = (value: unknown): value is {[key: string]: Value} =>
  value !== null && typeof value === "object" && !Array.isArray(value)
function equal(left: unknown, right: unknown): boolean {
  if(left === right) return true
  if(Array.isArray(left) && Array.isArray(right)) return left.length === right.length && left.every((value, index) => equal(value, right[index]))
  if(object(left) && object(right)) return Object.keys(left).length === Object.keys(right).length
    && Object.keys(left).every(key => Object.hasOwn(right, key) && equal(left[key], right[key]))
  return false
}
const mirrorValue = (value: Value): Value | Y.Map<unknown> => {
  if(!object(value)) return value
  const map = new Y.Map<unknown>()
  for(const [key, child] of Object.entries(value)) map.set(key, mirrorValue(child))
  return map
}
const readValue = (value: unknown): Value => value instanceof Y.Map
  ? Object.fromEntries([...value.entries()].map(([key, child]) => [key, readValue(child)])) : value as Value

/** Diff against the last delivered snapshot, so unrelated remote edits are not assignments. */
function reconcile(map: Y.Map<unknown>, before: {[key: string]: Value}, after: {[key: string]: Value}) {
  for(const key of Object.keys(before)) if(!Object.hasOwn(after, key)) map.delete(key)
  for(const [key, value] of Object.entries(after)) {
    if(Object.hasOwn(before, key) && equal(before[key], value)) continue
    const current = map.get(key)
    if(object(value) && object(before[key]) && current instanceof Y.Map) reconcile(current, before[key], value)
    else map.set(key, mirrorValue(value))
  }
}

type Binding = {
  block: HTMLScriptElement
  widget: Element
  key: string
  override: string | null
  mode: WidgetDataMode
  defaults: string
  before: Value
  /** Source text represented by `before`; only successful parses/renders are cached. */
  sourceText: string
  committing?: boolean
  connection?: WidgetDataConnection
  undo?: Y.UndoManager
  observe?: () => void
  unobservePersistence?: () => void
  flush?: () => void
  ready: boolean
  disposed: boolean
  error?: string
  queued?: boolean
}

function parse(text: string): Value {
  return text.trim() ? JSON.parse(text, (_key, value) => {
    if(typeof value === "number" && !Number.isFinite(value)) throw new TypeError("Widget JSON numbers must be finite")
    return value
  }) : {}
}

function serialize(value: Value): string {
  return JSON.stringify(value, (_key, child) => object(child)
    ? Object.fromEntries(Object.keys(child).sort().map(key => [key, child[key]])) : child).replace(/</g, "\\u003c")
}

// Logical time shared by local document and widget undo managers. A browser
// clock can assign the same timestamp to successive edits in different scopes.
let historySequence = 0
export const widgetDataHistoryTime = "widget-data-history-time"
export const widgetDataHistoryGroup = "widget-data-history-group"
export function stampUndo(manager: Y.UndoManager, group?: () => object | undefined, changed?: () => void, stateChanged?: () => void) {
  const stamp = ({stackItem}: {stackItem: {meta: Map<unknown, unknown>}}) => {
    stackItem.meta.set(widgetDataHistoryTime, ++historySequence)
    const token = manager.undoing || manager.redoing
      ? manager.currStackItem?.meta.get(widgetDataHistoryGroup) : group?.()
    if(token) stackItem.meta.set(widgetDataHistoryGroup, token)
    if(!manager.undoing && !manager.redoing) changed?.()
    stateChanged?.()
  }
  manager.on("stack-item-added", stamp)
  manager.on("stack-item-updated", stamp)
  if(stateChanged) {
    manager.on("stack-item-popped", stateChanged)
    manager.on("stack-cleared", stateChanged)
  }
}

/** Routes authored data blocks to scoped Yjs mirrors. No widget networking or UI. */
export class WidgetDataBindings {
  readonly #bindings = new Map<HTMLScriptElement, Binding>()
  readonly #defaults = new WeakMap<HTMLScriptElement, string>()
  #storage?: WidgetDataStorage
  readonly #origin = {}
  #busy = false
  #destroyed = false
  #grouping: object | undefined
  readonly #historyObservers = new Set<() => void>()
  readonly #historyStateObservers = new Set<() => void>()
  readonly #captureTimeouts = new WeakMap<Y.UndoManager, number>()
  readonly #fallbackDocumentId: string
  readonly #onDataRequest = (event: Event) => {
    const target = event.target
    if(!target || (target as Node).nodeType !== 1) return
    const block = target as HTMLScriptElement
    if(block.localName !== "script" || block.namespaceURI !== "http://www.w3.org/1999/xhtml"
      || !this.root.contains(block) || !this.isBlock(block)) return
    event.preventDefault()
    if(this.#busy) return
    const previous = this.#bindings.get(block)
    this.sync()
    const binding = this.#bindings.get(block)
    // A new binding already announced its pending state during sync. Replay only
    // a state that was installed before this request.
    if(!binding || binding !== previous || binding.disposed) return
    const stop = binding.connection?.observePersistence?.(state => this.#persistence(binding, state))
    stop?.()
    if(binding.ready) this.#render(binding)
    else if(binding.error) this.#dispatchError(block, binding.error)
    else this.#pending(block, binding.mode)
  }

  constructor(
    readonly root: HTMLElement,
    readonly supports: (widget: Element) => boolean,
    readonly options: WidgetDataOptions = {},
    readonly serverUrl?: string,
    readonly sessionId?: string,
  ) {
    this.options = {...options}
    this.#fallbackDocumentId = sessionId ?? crypto.randomUUID()
    this.root.addEventListener("datarequest", this.#onDataRequest)
  }

  get documentId() {
    return this.options.documentId
      ?? (this.root === this.root.ownerDocument.body ? this.root.ownerDocument.documentElement.id || undefined : undefined)
      ?? this.#fallbackDocumentId
  }

  isBlock(node: Node): node is HTMLScriptElement {
    const widget = node.parentElement
    return node.nodeType === 1 && (node as Element).localName === "script"
      && !!widget && this.supports(widget) && scopedWidgetDataBlocks(widget).get((node as Element).getAttribute("data-scope")) === node
  }

  defaults(block: HTMLScriptElement) {
    return this.#defaults.get(block) ?? block.textContent ?? ""
  }

  /** Undefined records request full discovery (also used after configuration changes). */
  sync(mutations?: readonly MutationRecord[]) {
    if(this.#busy || this.#destroyed) return
    this.#busy = true
    try {
      if(mutations) {
        const changed = this.#changedBindings(mutations)
        if(changed) {
          for(const binding of changed) if(binding.ready) this.#commit(binding)
          return
        }
      }
      const blocks = new Set([...this.root.querySelectorAll<HTMLScriptElement>('script[slot="data"]')].filter(block => this.isBlock(block)))
      const previousBindings = new Map([...this.#bindings.values()].map(binding =>
        [JSON.stringify([binding.widget.id, binding.override]), binding]))
      for(const [block, binding] of this.#bindings) {
        if(!blocks.has(block)) {
          // A type change alone leaves the participant's answer in the element.
          // Preserve replacement content written together with a new type.
          if(this.root.contains(block) && (isScopedWidgetDataType(block.type) || block.textContent === binding.sourceText)) {
            block.textContent = binding.defaults
          }
          this.#dispose(binding); this.#bindings.delete(block)
        }
      }
      const ids = new Map([...this.#bindings.values()].map(binding => [binding.widget.id, binding.widget]))
      const originals = new Map<Element, string>()
      for(const block of blocks) {
        const widget = block.parentElement!
        const override = block.getAttribute("data-scope")
        // A copy gets one new widget ID. Every block still needs the defaults
        // of its own declaration, even when both scripts have the same type.
        if(ids.has(widget.id) && ids.get(widget.id) !== widget) {
          originals.set(widget, widget.id)
          widget.id = `ww${crypto.randomUUID()}`
        }
        else if(!widget.id) widget.id = `ww${crypto.randomUUID()}`
        ids.set(widget.id, widget)
        const original = originals.get(widget) ?? widget.id
        const previous = previousBindings.get(JSON.stringify([original, override]))
        if(!this.#defaults.has(block) && previous) {
          this.#defaults.set(block, previous.defaults)
          block.textContent = previous.defaults
        }
        let policy: ReturnType<typeof effectiveDistribution>
        let mode: WidgetDataMode
        try {
          policy = widget.isConnected ? effectiveDistribution(widget) : null
          const scope = widgetDataScope(widget, block, policy?.config.scope)
          if(!scope) throw new TypeError("Unknown widget data-scope")
          // Never route the inherited block into an override's room.
          if(override === null && scopedWidgetDataBlocks(widget).has(scope)) throw new TypeError(`Duplicate widget data scope: ${scope}`)
          mode = scope
        }
        catch(error) {
          const previous = this.#bindings.get(block)
          if(previous) {
            block.textContent = previous.defaults
            this.#dispose(previous)
            this.#bindings.delete(block)
            this.#pending(block, previous.mode)
          }
          this.#error(block, error)
          continue
        }
        const groupingRevision = mode === "group" ? resolveGroupingRevision(policy?.config,
          () => policy ? widgetGroupingRevision(policy.element) : undefined, () => widgetGroupingRevision(widget)) : undefined
        const key = `${this.documentId}:${widget.id}:${mode}:${groupingRevision ?? ""}`
        let binding = this.#bindings.get(block)
        if(binding && (binding.key !== key || binding.override !== override || binding.widget !== widget)) {
          this.#dispose(binding); this.#bindings.delete(block); binding = undefined
        }
        if(!binding) {
          const defaults = this.defaults(block)
          // A replacement may be a clone of the last participant's rendered
          // block. Restore authored text before datapending exposes it.
          if(block.textContent !== defaults) block.textContent = defaults
          try {
            const before = parse(defaults)
            const portable = serialize(before)
            binding = {block, widget, key, override, mode, defaults: portable, before, sourceText: defaults, ready: false, disposed: false}
            this.#defaults.set(block, binding.defaults)
            this.#bindings.set(block, binding)
            const request: WidgetDataRequest = {document: this.documentId, widget: widget.id, mode, format: "json", ...(this.sessionId ? {documentRoom: this.sessionId} : {}), ...(groupingRevision ? {groupingRevision} : {})}
            this.#pending(block, mode)
            const connection = this.#resolve(request, binding)
            if(connection instanceof Promise) void connection.then(value => this.#connect(binding!, value)).catch(error => { if(!binding!.disposed) this.#error(block, error) })
            else this.#connect(binding, connection)
          }
          catch(error) { this.#error(block, error) }
        }
        else if(binding.ready) this.#commit(binding)
      }
    }
    finally { this.#busy = false }
  }

  /** Inspect the entire batch before committing: a scope change must win over data writes. */
  #changedBindings(mutations: readonly MutationRecord[]): Set<Binding> | undefined {
    const changed = new Set<Binding>()
    for(const mutation of mutations) {
      const target = mutation.target
      if(mutation.type === "attributes") {
        // A support predicate can depend on any widget attribute. Script opt-in,
        // widget identity/sharing and document identity also require discovery.
        if(target === this.root.ownerDocument.documentElement && mutation.attributeName === "id"
          || this.#bindings.has(target as HTMLScriptElement)
          || target.nodeType === 1 && ((target as Element).matches('script[slot="data"]')
            || (target as Element).querySelector(':scope > script[slot="data"]'))) return
      }
      else if(mutation.type === "childList") {
        // Text replacement inside a block is a data edit, not a widget insertion.
        // Element/PI changes may move, replace or reconfigure bindings anywhere.
        if([...mutation.addedNodes, ...mutation.removedNodes].some(node => node.nodeType === 1 || node.nodeType === 7)) return
        const binding = this.#bindings.get(target as HTMLScriptElement)
        if(binding) changed.add(binding)
        else if(this.isBlock(target)) return
      }
      else if(mutation.type === "characterData") {
        if(target.nodeType === 7) return // Grouping instructions can change scope.
        const parent = target.parentNode
        const binding = this.#bindings.get(parent as HTMLScriptElement)
        if(binding) changed.add(binding)
        else if(parent && this.isBlock(parent)) return
      }
    }
    return changed
  }

  #resolve(request: WidgetDataRequest, binding: Binding) {
    return this.options.resolve?.(request) ?? (this.serverUrl && this.sessionId ? this.#network(request, binding) : this.#offline(request, binding))
  }

  #connect(binding: Binding, connection: WidgetDataConnection) {
    if(binding.disposed || this.#destroyed) { connection.destroy?.(); return }
    binding.connection = connection
    binding.unobservePersistence = connection.observePersistence?.(state => this.#persistence(binding, state))
    const ready = () => {
      if(binding.disposed || this.#destroyed) return
      const data = connection.doc.getMap("data")
      if(!data.has("value")) connection.doc.transact(() => data.set("value", mirrorValue(binding.before)), this.#origin)
      binding.undo = new Y.UndoManager(data, {trackedOrigins: new Set([this.#origin])})
      stampUndo(binding.undo, () => this.#grouping, () => this.#historyObservers.forEach(callback => callback()), this.#notifyHistoryState)
      if(this.#grouping) this.#group(binding.undo)
      binding.observe = () => {
        // Notify outside the Yjs transaction, so widget callbacks start their own operations.
        if(binding.queued) return
        binding.queued = true
        queueMicrotask(() => { binding.queued = false; if(!binding.disposed) this.#render(binding) })
      }
      binding.flush = () => { if(!this.#busy && binding.ready) this.#commit(binding) }
      connection.doc.on("beforeTransaction", binding.flush)
      data.observeDeep(binding.observe)
      binding.ready = true
      this.#render(binding, false)
    }
    if(connection.ready) void connection.ready.then(ready).catch(error => { if(!binding.disposed && !this.#destroyed) this.#error(binding.block, error) })
    else ready()
  }

  #commit(binding: Binding) {
    if(binding.disposed || binding.committing || !isScopedWidgetDataBlock(binding.block) || !this.root.contains(binding.widget)) return
    const text = binding.block.textContent ?? ""
    if(text === binding.sourceText) return
    binding.committing = true
    try {
      const after = parse(text)
      // Validate that the accepted snapshot can be represented in an HTML data block.
      serialize(after)
      binding.sourceText = text
      if(equal(after, binding.before)) return
      const before = binding.before
      binding.before = after
      const doc = binding.connection!.doc
      doc.transact(() => {
        const data = doc.getMap("data"), current = data.get("value")
        if(object(before) && object(after) && current instanceof Y.Map) reconcile(current, before, after)
        else data.set("value", mirrorValue(after))
      }, this.#origin)
    }
    catch(error) { this.#error(binding.block, error) }
    finally { binding.committing = false }
  }

  #render(binding: Binding, captureWrites = true) {
    if(!isScopedWidgetDataBlock(binding.block) || !this.root.contains(binding.widget)) return
    try {
      // Capture writes made since the last snapshot before replacing its DOM representation.
      if(captureWrites) this.#commit(binding)
      const value = readValue(binding.connection!.doc.getMap("data").get("value"))
      const text = serialize(value)
      binding.before = value
      if(binding.block.textContent !== text) binding.block.textContent = text
      binding.sourceText = text
      binding.error = undefined
      const Event = binding.block.ownerDocument.defaultView?.CustomEvent ?? CustomEvent
      const {scopeId, participantId, members} = binding.connection!
      binding.block.dispatchEvent(new Event("datachange", {bubbles: true, detail: {
        mode: binding.mode, ...(scopeId ? {scopeId} : {}), ...(participantId ? {participantId} : {}),
        ...(members ? {members: [...members]} : {}),
      }}))
    }
    catch(error) { this.#error(binding.block, error) }
  }

  #pending(block: HTMLScriptElement, mode: WidgetDataMode) {
    const Event = block.ownerDocument.defaultView?.CustomEvent ?? CustomEvent
    block.dispatchEvent(new Event("datapending", {bubbles: true, detail: {mode}}))
  }

  #persistence(binding: Binding, state: WidgetDataPersistenceState) {
    if(binding.disposed || this.#destroyed) return
    const Event = binding.block.ownerDocument.defaultView?.CustomEvent ?? CustomEvent
    binding.block.dispatchEvent(new Event("datapersistence", {bubbles: true, detail: {...state}}))
  }

  #error(block: HTMLScriptElement, error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    const binding = this.#bindings.get(block)
    if(binding && !binding.disposed) binding.error = message
    this.#dispatchError(block, message)
  }

  #dispatchError(block: HTMLScriptElement, message: string) {
    const Event = block.ownerDocument.defaultView?.CustomEvent ?? CustomEvent
    block.dispatchEvent(new Event("dataerror", {bubbles: true, detail: {message}}))
  }

  async #network(request: WidgetDataRequest, binding: Binding): Promise<WidgetDataConnection> {
    const endpoint = new URL("/api/widget-data/resolve", this.serverUrl!.replace(/^ws/, "http"))
    const resolveScope = async () => {
      let response: Response
      for(let attempt = 0; ; attempt++) {
        if(binding.disposed) throw new Error("Widget data binding was removed")
        response = await fetch(endpoint, {method: "POST", credentials: "include", headers: {"Content-Type": "application/json"}, body: JSON.stringify(request)})
        if(response.status !== 409 || attempt >= 8) break
        await new Promise(resolve => setTimeout(resolve, Math.min(100 * 2 ** attempt, 1000)))
      }
      if(!response.ok) throw new Error(`Widget data scope could not be resolved (${response.status})`)
      const result = await response.json()
      if(typeof result.room !== "string" || !result.room.startsWith("widget-data-") || typeof result.token !== "string") throw new TypeError("Invalid widget data connection")
      const {participantId, members} = result
      if(participantId !== undefined && typeof participantId !== "string"
        || members !== undefined && (!Array.isArray(members) || !members.every(id => typeof id === "string")
          || !members.includes(participantId))) throw new TypeError("Invalid widget participant identity")
      return result as {room: string, token: string, participantId?: string, members?: string[]}
    }
    const {room, token, participantId, members} = await resolveScope()
    if(binding.disposed) throw new Error("Widget data binding was removed")
    const doc = new Y.Doc()
    const provider = new WebsocketProvider(this.serverUrl!, room, doc, {params: {token}, disableBc: true, connect: false})
    const ready = new Promise<void>(resolve => provider.on("sync", (synced: boolean) => { if(synced) resolve() }))
    const handler = provider.messageHandlers[messageSync]
    provider.messageHandlers[messageSync] = (...args) => { if(binding.ready) this.#commit(binding); handler(...args) }
    let stopped = false
    let retry: ReturnType<typeof setTimeout> | undefined
    const reconnect = async () => {
      if(stopped || binding.disposed) return
      try {
        const scope = await resolveScope()
        if(stopped || binding.disposed) return
        if(scope.room !== room || scope.participantId !== participantId || JSON.stringify(scope.members) !== JSON.stringify(members)) {
          // A changed server assignment must never receive the previous scope's CRDT updates.
          this.#dispose(binding)
          this.#bindings.delete(binding.block)
          binding.block.textContent = binding.defaults
          this.sync()
          return
        }
        provider.params.token = scope.token
        provider.connect()
      }
      catch(error) {
        if(stopped || binding.disposed) return
        this.#error(binding.block, error)
        retry = setTimeout(reconnect, 2500)
      }
    }
    provider.on("connection-close", () => {
      if(stopped || binding.disposed) return
      // Renew capabilities and reauthorize before the provider's automatic retry.
      provider.shouldConnect = false
      retry = setTimeout(reconnect, 100)
    })
    provider.connect()
    return {doc, scopeId: room, participantId, members, ready, destroy: () => { stopped = true; clearTimeout(retry); provider.destroy(); doc.destroy() }}
  }

  #offline(request: WidgetDataRequest, binding: Binding): WidgetDataConnection {
    // Group membership requires an authoritative resolver, even when offline.
    if(request.mode === "group") throw new Error("Group widget data requires a server scope resolver")
    const key = JSON.stringify([request.document, request.widget, request.format, request.mode, request.mode === "individual" ? this.options.userId ?? "local-development" : "all"])
    if(!this.#storage) {
      let storage: Storage | undefined, indexedDatabase: IDBFactory | undefined
      try { storage = this.root.ownerDocument.defaultView?.localStorage }
      catch { /* Opaque origins can still edit in memory. */ }
      try { indexedDatabase = this.root.ownerDocument.defaultView?.indexedDB }
      catch { /* Report unavailable persistence through its own status event. */ }
      this.#storage = new WidgetDataStorage(indexedDatabase, storage)
    }
    const defaults = binding.before
    return {...this.#storage.connect(`webwriter-widget-data:${key}`, doc => {
      const data = doc.getMap("data")
      if(!data.has("value")) data.set("value", mirrorValue(defaults))
    }), scopeId: key}
  }

  /** Wait for offline restoration before reading or writing participant data. */
  async whenReady() {
    await Promise.all([...this.#bindings.values()].map(binding => binding.connection?.ready))
  }

  /** Call after DOM synchronization; resolves only when offline writes commit. */
  async flushPersistence() {
    await this.#storage?.flush()
  }

  history(kind: "undo" | "redo") {
    return this.historyManagers(kind)[0]
  }

  historyManagers(kind: "undo" | "redo") {
    return [...this.#bindings.values()].flatMap(binding => binding.undo ? [binding.undo] : [])
      .filter(manager => (kind === "undo" ? manager.undoStack : manager.redoStack).length)
      .sort((a, b) => Number((kind === "undo" ? b.undoStack : b.redoStack).at(-1)?.meta.get(widgetDataHistoryTime) ?? 0)
        - Number((kind === "undo" ? a.undoStack : a.redoStack).at(-1)?.meta.get(widgetDataHistoryTime) ?? 0))
  }

  observeHistory(callback: () => void) {
    this.#historyObservers.add(callback)
    return () => { this.#historyObservers.delete(callback) }
  }

  readonly #notifyHistoryState = () => { this.#historyStateObservers.forEach(callback => callback()) }

  /** Unlike new-edit observers, this also includes undo, redo and removed bindings. */
  observeHistoryState(callback: () => void) {
    this.#historyStateObservers.add(callback)
    return () => { this.#historyStateObservers.delete(callback) }
  }

  clearRedo() { for(const manager of this.historyManagers("redo")) manager.clear(false, true) }

  stopCapturing() { for(const binding of this.#bindings.values()) binding.undo?.stopCapturing() }

  #group(manager: Y.UndoManager) {
    this.#captureTimeouts.set(manager, manager.captureTimeout)
    manager.captureTimeout = Infinity
  }

  startUndoGroup(group: object = {}) {
    this.#grouping = group
    for(const binding of this.#bindings.values()) if(binding.undo) this.#group(binding.undo)
  }

  endUndoGroup() {
    this.#grouping = undefined
    for(const binding of this.#bindings.values()) {
      if(binding.undo) binding.undo.captureTimeout = this.#captureTimeouts.get(binding.undo) ?? binding.undo.captureTimeout
    }
  }

  /** Normal exports contain authored defaults; participant snapshots are explicit. */
  writeDefaults(clone: ParentNode, current = false) {
    for(const binding of this.#bindings.values()) {
      clone.querySelectorAll('[id]').forEach(widget => {
        if(widget.id !== binding.widget.id) return
        const block = scopedWidgetDataBlocks(widget).get(binding.override)
        if(block) block.textContent = current && binding.ready
          ? serialize(readValue(binding.connection!.doc.getMap("data").get("value"))) : binding.defaults
      })
    }
  }

  #dispose(binding: Binding) {
    binding.disposed = true
    if(binding.observe) binding.connection?.doc.getMap("data").unobserveDeep(binding.observe)
    if(binding.flush) binding.connection?.doc.off("beforeTransaction", binding.flush)
    binding.unobservePersistence?.()
    binding.undo?.destroy()
    this.#notifyHistoryState()
    binding.connection?.destroy?.()
  }

  destroy() {
    this.#destroyed = true
    this.root.removeEventListener("datarequest", this.#onDataRequest)
    this.#historyObservers.clear()
    this.#historyStateObservers.clear()
    for(const binding of this.#bindings.values()) {
      if(this.root.contains(binding.block)) binding.block.textContent = binding.defaults
      this.#dispose(binding)
    }
    this.#bindings.clear()
    this.#storage?.destroy()
  }
}
