import type {LocalizedText} from "./options"
import {isDataBlockType, isScopedWidgetDataBlock, isWidgetDataScope, scopedWidgetDataBlocks, widgetDataBlock, widgetDataScope, type WidgetDataScope} from "./widget-data-block.js"

export {isDataBlockType}

export type * from "./options"
export {requestMedia} from "./options"
export * from "./shapes"

const offlineAssets = new WeakMap<Element, Readonly<Record<string, string>>>()

/** Resolve a declared asset to its embedded URL in Offline HTML. */
export function assetURL(url: string | URL, owner: Document = document): string {
  const href = new URL(url).href
  const manifest = owner.head?.querySelector('script#webwriter-offline-assets[type="application/json"]')
  if(!manifest) return href
  let assets = offlineAssets.get(manifest)
  if(!assets) {
    assets = JSON.parse(manifest.textContent ?? "{}") as Readonly<Record<string, string>>
    offlineAssets.set(manifest, assets)
  }
  const embedded = assets[href]
  if(typeof embedded !== "string" || !embedded.startsWith("data:")) {
    throw new Error(`Asset is unavailable in Offline HTML: ${href}`)
  }
  return embedded
}

/** The live host sends each player only their own view. */
export type GameView = {
  widget: string
  game: string
  revision: number
  members: readonly string[]
  participantId: string
  board: unknown
  inbox?: unknown
}
export type RefereeState = {board: unknown, inboxes?: Record<string, unknown>, secret?: unknown}
export type RefereeInput = Pick<GameView, "widget" | "game" | "revision" | "members"> & {
  tag: string
  time: number
  /** All three are absent on the initial deal. */
  state?: RefereeState
  participantId?: string
  action?: unknown
}

export type {WidgetDataScope}
export type WidgetDataMode = WidgetDataScope | "local"
type WidgetDataIdentity = {
  scopeId?: string
  participantId?: string
  members?: readonly string[]
}

type DataState = {
  scope: string
  mode: WidgetDataMode
  managed: boolean
  ready: boolean
  error: Error | null
  identity: WidgetDataIdentity
  lastText?: string | null
}

export type WidgetSnapshot = Readonly<WidgetDataIdentity & {
  editable: boolean
  lang: string
  attributes: Readonly<Record<string, string | null>>
  data: string | null
  dataBlock: HTMLScriptElement | null
  dataMode: WidgetDataMode
  dataReady: boolean
  dataError: Error | null
}>

type WidgetRuntimeCallbacks = {
  frameworkAttributes?: readonly string[]
  language?: () => string
  editable?: () => boolean
  update?: (name?: string, previous?: unknown) => void
}

type ContextFollowers = {runtimes: Set<WidgetRuntime>, observer: MutationObserver}
const internals = new WeakMap<HTMLElement, ElementInternals>()

/** Share one attachment between accessibility, editor states and form controls.
 * Pass an existing attachment once if a base class created it. */
export function widgetInternals(host: HTMLElement, existing?: ElementInternals): ElementInternals {
  const current = internals.get(host)
  if(current) {
    if(existing && existing !== current) throw new TypeError("The widget already has different internals")
    return current
  }
  const value = existing ?? host.attachInternals()
  internals.set(host, value)
  return value
}

const contextFollowers = new WeakMap<Document, ContextFollowers>()
const dataEvents = ["datapending", "datachange", "dataerror", "datarelease"] as const
export const widgetRuntimeAttributes: readonly string[] = ["contenteditable", "lang", "data-scope", "id"]

/** The language of an element as HTML defines it: a shadow tree takes the language of its host. */
export function widgetLanguage(host: HTMLElement) {
  for(let node: Element | null = host; node;) {
    const source = node.closest("[lang]")
    if(source) return source.getAttribute("lang") ?? ""
    const root = node.getRootNode()
    node = root instanceof ShadowRoot ? root.host : null
  }
  return ""
}

/** Observes an authored custom element. Snapshots are read-only views of its DOM. */
export class WidgetRuntime {
  readonly #attributes: string[]

  constructor(readonly host: HTMLElement, private readonly callbacks: WidgetRuntimeCallbacks = {}) {
    // Registration fixes the native observation list. Only authored additions
    // belong in snapshots, even when the underlying framework observes props.
    const names = (host.constructor as WidgetElementConstructor).observedAttributes ?? []
    this.#attributes = [...new Set(names)].filter(name =>
      !widgetRuntimeAttributes.includes(name) && !callbacks.frameworkAttributes?.includes(name))
  }

  #observedDocument?: Document
  #language?: string
  #editable?: boolean
  #listeners = new Set<() => void>()
  #snapshots = new Map<WidgetDataScope | undefined, WidgetSnapshot>()

  get lang() { return this.callbacks.language?.() ?? widgetLanguage(this.host) }
  get editable() { return this.callbacks.editable?.() ?? this.host.isContentEditable }

  /** Pass a data-scope override to read that block. Snapshots are stable until an observed value changes. */
  readonly getSnapshot = (scope?: WidgetDataScope): WidgetSnapshot => {
    const dataBlock = scope ? scopedWidgetDataBlocks(this.host).get(scope) ?? null : this.dataBlock
    const state = this.#current(dataBlock)
    const previous = this.#snapshots.get(scope)
    const attributes = Object.fromEntries(this.#attributes.map(name => [name, this.host.getAttribute(name)]))
    const sameAttributes = previous && Object.keys(attributes).length === Object.keys(previous.attributes).length
      && Object.entries(attributes).every(([name, value]) => previous.attributes[name] === value)
    const next = {
      editable: this.editable,
      lang: this.lang,
      attributes: sameAttributes ? previous.attributes : Object.freeze(attributes),
      data: dataBlock?.textContent ?? null,
      dataBlock,
      dataMode: state?.mode ?? "local",
      dataReady: (!scope || !!dataBlock) && this.#isDataReady(dataBlock, state),
      dataError: state?.error ?? null,
      scopeId: state?.identity.scopeId,
      participantId: state?.identity.participantId,
      members: state?.identity.members,
    }
    if(previous && Object.entries(next).every(([key, value]) => previous[key as keyof WidgetSnapshot] === value)) return previous
    this.#snapshots.set(scope, Object.freeze(next))
    return next
  }

  /** Subscribe to host updates and return an unsubscribe function. */
  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  #publish(name?: string, previous?: unknown) {
    this.callbacks.update?.(name, previous)
    this.#listeners.forEach(listener => listener())
  }

  attributeChanged(name: string, oldValue: string | null, value: string | null) {
    if(oldValue === value) return
    if(name === "lang" || name === "contenteditable") {
      this.contextChanged()
    }
    else if(name === "data-scope" || name === "id") {
      if(this.host.isConnected) this.#syncData()
    }
    else if(this.#attributes.includes(name)) this.#publish(name, oldValue)
  }

  contextChanged() {
    const language = this.lang, editable = this.editable
    if(language !== this.#language) {
      const before = this.#language
      this.#language = language
      this.#publish("lang", before)
    }
    if(editable !== this.#editable) {
      const before = this.#editable
      this.#editable = editable
      this.#publish("editable", before)
    }
  }

  get dataBlock(): HTMLScriptElement | null {
    return widgetDataBlock(this.host)
  }

  #scope(block: HTMLScriptElement | null) {
    const override = block?.getAttribute("data-scope")
    return JSON.stringify([this.host.ownerDocument.documentElement.id, this.host.id,
      block?.type, block?.getAttribute("slot"), override, override ?? this.host.getAttribute("data-scope"),
      ...Array.from(this.host.childNodes).filter(node => node.nodeType === 7 && node.nodeName === "ww-grouping").map(node => node.nodeValue)])
  }

  get data() { return this.dataBlock?.textContent ?? null }
  set data(value: string | null) { this.setData(this.dataType ?? "text/plain", value ?? "") }
  get dataType() { return this.dataBlock?.type ?? (this.host.constructor as {dataType?: string}).dataType }

  #states = new Map<HTMLScriptElement | null, DataState>()
  #syncing = false
  #firstBlock?: HTMLScriptElement | null
  #contentObserver?: MutationObserver

  /** False while the current participant scope is loading or unavailable. */
  get dataReady() { return this.#isDataReady(this.dataBlock) }

  #current(block: HTMLScriptElement | null) {
    const state = this.#states.get(block)
    return state && state.scope === this.#scope(block) ? state : undefined
  }

  #isDataReady(block: HTMLScriptElement | null, state = this.#current(block)) {
    return this.host.isConnected && (!isScopedWidgetDataBlock(block) || !!state?.ready)
  }

  #state(block: HTMLScriptElement | null): DataState {
    const scope = this.#scope(block)
    const current = this.#states.get(block)
    if(current?.scope === scope) return current
    const state: DataState = {scope, mode: "local", managed: false, ready: false, error: null, identity: {}}
    this.#states.set(block, state)
    return state
  }

  #syncData() {
    if(!this.host.isConnected || this.#syncing) return
    this.#syncing = true
    try {
      const blocks = new Set<HTMLScriptElement | null>(scopedWidgetDataBlocks(this.host).values())
      if(!blocks.size) blocks.add(this.dataBlock)
      // The order of explicit overrides can change the default block.
      const first = blocks.values().next().value
      let changed = blocks.size !== this.#states.size || this.#firstBlock !== first
      this.#firstBlock = first
      for(const block of this.#states.keys()) if(!blocks.has(block)) this.#states.delete(block)
      for(const block of blocks) {
        const previous = this.#states.get(block)
        const state = this.#state(block)
        if(state !== previous) changed = true
        if(state !== previous && isScopedWidgetDataBlock(block)) {
          const Request = this.host.ownerDocument.defaultView?.CustomEvent ?? CustomEvent
          // The host may synchronously deliver several blocks during one request.
          const request = new Request("datarequest", {bubbles: true, cancelable: true})
          if(!block.dispatchEvent(request)) state.managed = true
        }
        if(!state.managed && state.lastText !== (block?.textContent ?? null)) {
          this.#acceptData(block, state)
          changed = true
        }
      }
      if(changed) this.#publish("data")
    }
    finally { this.#syncing = false }
  }

  #acceptData(block: HTMLScriptElement | null, state: DataState) {
    state.ready = true
    state.lastText = block?.textContent ?? null
    state.error = null
  }

  #dataEvent = (event: Event) => {
    const block = event.target as HTMLScriptElement | null
    if(!this.host.isConnected || block?.parentElement !== this.host || !isScopedWidgetDataBlock(block)
      || scopedWidgetDataBlocks(this.host).get(block.getAttribute("data-scope")) !== block) return
    if(event.type === "datarelease") {
      this.#states.delete(block)
      this.#syncData()
      return
    }
    const detail = (event as CustomEvent<WidgetDataIdentity & {mode?: WidgetDataMode, message?: string}>).detail
    const state = this.#state(block)
    state.managed = true
    if(detail?.mode) state.mode = detail.mode
    else if(state.mode === "local") state.mode = widgetDataScope(this.host, block) ?? "local"
    if(event.type === "datachange") {
      const {scopeId, participantId, members} = detail ?? {}
      const previous = state.identity.members
      const sameMembers = previous && members && previous.length === members.length && previous.every((id, i) => id === members[i])
      state.identity = {scopeId, participantId, members: sameMembers ? previous : members && Object.freeze([...members])}
      this.#acceptData(block, state)
    }
    else {
      if(event.type === "datapending") {
        state.ready = false
        state.identity = {}
        state.error = null
      }
      else {
        state.error = new Error(detail?.message ?? "Widget data is unavailable")
      }
    }
    if(!this.#syncing) this.#publish("data")
  }

  /** Updates a data block in place. Pass {"data-scope": "individual"} to target
   * an explicit override. A managed block must be ready before a write. */
  setData(type: string, value: string, attrs: LocalizedText = {}) {
    if(!isDataBlockType(type)) throw new TypeError(`'${type}' is not a data block type`)
    if(Object.keys(attrs).some(name => name.toLowerCase() === "src")) throw new TypeError("Data blocks cannot have src")
    this.#syncData()
    const scope = Object.entries(attrs).find(([name]) => name.toLowerCase() === "data-scope")?.[1]
    if(scope !== undefined && !isWidgetDataScope(scope)) throw new TypeError("Unknown widget data-scope")
    const old = scope ? scopedWidgetDataBlocks(this.host).get(scope) : this.dataBlock
    const slot = Object.entries(attrs).find(([name]) => name.toLowerCase() === "slot")?.[1] ?? old?.getAttribute("slot")
    if(slot === "data" && type !== "application/json") throw new TypeError("Widget data requires application/json")
    if(scope && !old) throw new DOMException("Missing widget data-scope block", "InvalidStateError")
    if(old && this.#states.get(old)?.managed && !this.#isDataReady(old)) throw new DOMException("Wait for the current data scope to become ready", "InvalidStateError")
    const text = type === "application/json" ? value.replace(/</g, "\\u003c") : value
    if(/<\/script[\s/>]/i.test(text)) throw new TypeError("Data blocks cannot contain a closing script tag")
    const block = old ?? this.host.ownerDocument.createElement("script")
    for(const [name, value] of Object.entries(attrs)) block.setAttribute(name, value)
    block.type = type
    block.textContent = text
    if(!old) this.host.append(block)
    // Local writes are visible immediately. Remember the accepted text so
    // the observer does not report the same mutation a second time.
    const state = this.#current(block)
    if(state && !state.managed) this.#acceptData(block, state)
    this.#publish("data")
  }

  connect() {
    const {host} = this
    if(this.#observedDocument) return
    const doc = this.#observedDocument = host.ownerDocument
    const Observer = doc.defaultView?.MutationObserver ?? MutationObserver
    let followers = contextFollowers.get(doc)
    if(!followers) {
      const runtimes = new Set<WidgetRuntime>()
      const observer = new Observer(() => runtimes.forEach(runtime => runtime.contextChanged()))
      observer.observe(doc.documentElement, {attributes: true, attributeFilter: ["lang", "contenteditable"], subtree: true})
      followers = {runtimes, observer}
      contextFollowers.set(doc, followers)
    }
    followers.runtimes.add(this)
    this.#states.clear()
    this.#language = undefined
    this.contextChanged()
    // Listen to native DOM events on hosts that also expose framework events.
    const events = doc.defaultView?.EventTarget.prototype ?? EventTarget.prototype
    for(const type of dataEvents) events.addEventListener.call(host, type, this.#dataEvent)
    this.#contentObserver = new Observer(() => this.#syncData())
    this.#contentObserver.observe(host, {childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["type", "src", "slot", "data-scope"]})
    this.#syncData()
  }

  disconnect() {
    const doc = this.#observedDocument
    if(!doc) return
    this.#observedDocument = undefined
    this.#contentObserver?.disconnect()
    this.#contentObserver = undefined
    const events = doc.defaultView?.EventTarget.prototype ?? EventTarget.prototype
    for(const type of dataEvents) events.removeEventListener.call(this.host, type, this.#dataEvent)
    // Keep the managed write guard until reconnect, without retaining a player's identity.
    for(const state of this.#states.values()) {
      state.ready = false
      state.identity = {}
    }
    this.#snapshots.clear()
    const followers = contextFollowers.get(doc)
    followers?.runtimes.delete(this)
    if(followers && !followers.runtimes.size) {
      followers.observer.disconnect()
      contextFollowers.delete(doc)
    }
  }
}

interface Lifecycle {
  connectedCallback?(): void
  disconnectedCallback?(): void
  attributeChangedCallback?(name: string, oldValue: string | null, value: string | null): void
}
type WidgetElementConstructor = (new (...args: any[]) => HTMLElement & Lifecycle) & {observedAttributes?: readonly string[]}
export type WidgetHost = HTMLElement & {readonly widgetRuntime: WidgetRuntime}

/** Opt in only when the widget supports reparenting without reconnecting.
 * A move made with insertBefore still follows the normal disconnect/connect path. */
export function withStatePreservingMoves<T extends new (...args: any[]) => WidgetHost & {connectedMoveCallback?(): void}>(Base: T): T & {
  new (...args: any[]): {connectedMoveCallback(): void}
} {
  return class extends Base {
    connectedMoveCallback() {
      this.widgetRuntime.contextChanged()
      super.connectedMoveCallback?.()
    }
  }
}

/** Add the runtime to a custom-element class before registering it. */
export function withWidgetRuntime<T extends WidgetElementConstructor>(Base: T): T & {
  new (...args: any[]): WidgetHost & {
    connectedCallback(): void
    disconnectedCallback(): void
    attributeChangedCallback(name: string, oldValue: string | null, value: string | null): void
  }
  readonly observedAttributes: string[]
} {
  return class WidgetElement extends Base {
    static get observedAttributes(): string[] {
      return [...new Set([...(super.observedAttributes ?? []), ...widgetRuntimeAttributes])]
    }

    readonly widgetRuntime = new WidgetRuntime(this, {
      frameworkAttributes: Base.observedAttributes,
    })

    connectedCallback() {
      this.widgetRuntime.connect()
      super.connectedCallback?.()
    }

    disconnectedCallback() {
      this.widgetRuntime.disconnect()
      super.disconnectedCallback?.()
    }

    attributeChangedCallback(name: string, oldValue: string | null, value: string | null) {
      if(Base.observedAttributes?.includes(name)) super.attributeChangedCallback?.(name, oldValue, value)
      this.widgetRuntime.attributeChanged(name, oldValue, value)
    }
  }
}
