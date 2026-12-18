import {LitElement, adoptStyles} from "lit"
import {SignalWatcher} from "@lit-labs/signals"
import {DECLARATION_NAMES} from "@webwriter/widget/base"
import type * as WidgetOptions from "@webwriter/widget"
import {WidgetRuntime, requestMedia, widgetLanguage, widgetRuntimeAttributes,
  type LocalizedText, type Options,
  type Conversions} from "@webwriter/widget"

// Inspector
export {requestMedia, widgetInternals, withStatePreservingMoves, type LocalizedText, type Options, type OptionAvailability, type OptionGroupDeclaration,
  type OptionDeclaration, type BooleanOptionDeclaration, type StringOptionDeclaration, type NumberOptionDeclaration,
  type DateOptionDeclaration, type DatetimeLocalOptionDeclaration, type EmailOptionDeclaration, type PasswordOptionDeclaration,
  type TelOptionDeclaration, type TimeOptionDeclaration, type UrlOptionDeclaration, type ObjectOptionDeclaration,
  type ColorOptionDeclaration, type MediaOptionDeclaration, type ReferenceOptionDeclaration, type SelectOptionDeclaration,
  type SelectOptionChoice, type ActionDeclaration, type ShortcutKey, type MediaOptionKind, type RequestMediaDetail} from "@webwriter/widget"
export {renderWidgetOptionField, renderWidgetOptions} from "./widget-option-controls"
export {widgetOptionControlStyles} from "./widget-option-controls.styles"
export * from "./widget-options"

// Connections
export * from "@lit-labs/signals"
export {isNumber, isString, isBoolean, isSeries, isTable, hasShape, effectAccepts, type Table, type Series, type SignalShape, type SignalShapes,
  type SignalValue, type SignalDeclaration, type EffectDeclaration, type ReadableSignal} from "@webwriter/widget"

// Responses
export {isDataBlockType, type WidgetDataScope, type WidgetDataMode, type WidgetSnapshot,
  type GameView, type RefereeInput, type RefereeState} from "@webwriter/widget"

// Editor integration
export type {Conversions, ElementImportHandler, ElementExportHandler} from "@webwriter/widget"

const registries = new WeakMap<typeof LitElementWw, CustomElementRegistry>()
// Declaration merging permits both getters and fields in widget subclasses
// without installing accessors that can intercept existing instance writes.
export interface LitElementWw {
  /** A field or getter. Dispatch optionschange when the declarations change. */
  get options(): Options | undefined
  /** Named outputs with metadata and stable read-only signals. */
  get signals(): Record<string, WidgetOptions.SignalDeclaration> | undefined
  /** Each name is a lowercase effect attribute. */
  get effects(): Record<string, WidgetOptions.EffectDeclaration> | undefined
}

const warnedDeclarations = new WeakMap<Function, Set<string>>()

function warnForDeclarationClashes(widget: LitElementWw) {
  // Lit exposes this set in its development build. Local widget previews can
  // also use the published build of Lit.
  const location = widget.ownerDocument.defaultView?.location
  if(!("litIssuedWarnings" in globalThis) && !["localhost", "127.0.0.1", "[::1]"].includes(location?.hostname ?? "")) return
  const owner = widget.constructor
  let warned = warnedDeclarations.get(owner)
  if(!warned) warnedDeclarations.set(owner, warned = new Set())
  const own = widget as unknown as Record<string, unknown>
  const isMap = (value: unknown) => {
    if(!value || typeof value !== "object") return false
    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
  }
  for(const name of DECLARATION_NAMES) {
    if(warned.has(name)) continue
    let valid: boolean
    try {
      const value = own[name]
      valid = name === "data" ? !Object.hasOwn(widget, name)
        : value === undefined || (name === "localize"
          ? typeof (value as {getLocale?: unknown} | null)?.getLocale === "function"
            && typeof (value as {setLocale?: unknown} | null)?.setLocale === "function"
          : isMap(value) && Object.values(value as object).every(isMap))
    }
    catch { valid = false }
    if(!valid) {
      warned.add(name)
      console.warn(`<${widget.localName}> uses "${name}" for a value that conflicts with the WebWriter widget API.`)
    }
  }
}

/** Optional WebWriter conveniences for Lit widgets. The authored DOM remains
 * authoritative; only registry, readiness, and notification state are retained. */
export class LitElementWw extends SignalWatcher(LitElement) {
  // Wider than CustomElementConstructor: component libraries type properties such as
  // `autocorrect` differently from the DOM library, and their classes have to fit here.
  static scopedElements: Record<string, new (...parameters: any[]) => Element> = {}
  /** Synchronous import and export handlers by native HTML tag. */
  declare static readonly conversions?: Conversions
  static readonly dataType: string | undefined = undefined

  protected localize?: {getLocale: () => string, setLocale: (locale: string) => Promise<void>}

  /** One native registry per concrete widget class, shared by its instances. */
  get registry() {
    const constructor = this.constructor as typeof LitElementWw
    let registry = registries.get(constructor)
    if(!registry) {
      registry = new CustomElementRegistry()
      for(const [name, element] of Object.entries(constructor.scopedElements)) registry.define(name, element as CustomElementConstructor)
      registries.set(constructor, registry)
    }
    return registry
  }

  protected createRenderRoot() {
    const constructor = this.constructor as typeof LitElementWw
    const registry = this.registry
    const root = this.shadowRoot ?? this.attachShadow({...constructor.shadowRootOptions, customElementRegistry: registry})
    adoptStyles(root, constructor.elementStyles)
    this.renderOptions.renderBefore ??= root.firstChild
    const customElementRegistry = (root as ShadowRoot & {customElementRegistry: CustomElementRegistry}).customElementRegistry
    this.renderOptions.creationScope = {
      importNode: (node, deep) => this.ownerDocument.importNode(node, {customElementRegistry, selfOnly: !deep}),
    }
    return root
  }

  get editable() { return this.isContentEditable }

  /** An explicit lang="" stops inheritance. Inherited values stay off the DOM. */
  get lang(): string { return widgetLanguage(this) }
  set lang(value: string | null) {
    if(value === null || value === undefined) this.removeAttribute("lang")
    else this.setAttribute("lang", value)
  }

  static get observedAttributes() {
    return [...new Set([...super.observedAttributes, ...widgetRuntimeAttributes])]
  }

  attributeChangedCallback(name: string, oldValue: string | null, value: string | null) {
    super.attributeChangedCallback(name, oldValue, value)
    this.#runtime.attributeChanged(name, oldValue, value)
  }

  #runtime = new WidgetRuntime(this, {
    language: () => this.lang,
    editable: () => this.editable,
    update: (name, previous) => {
      if(name === "editable" || name === "data" || name === "lang") this.requestUpdate(name, previous)
      else this.requestUpdate()
      if(name === "lang" && this.isConnected && this.localize) {
        const failed = (error: unknown) => {
          this.dispatchEvent(new CustomEvent("localizationerror", {detail: {error}}))
          this.requestUpdate()
        }
        try { void Promise.resolve(this.localize.setLocale(this.lang)).then(() => this.requestUpdate(), failed) }
        catch(error) { failed(error) }
      }
    },
  })

  get widgetRuntime() { return this.#runtime }

  get data() { return this.#runtime.data }
  set data(value: string | null) { this.setData(this.dataType ?? "text/plain", value ?? "") }
  get dataType() { return this.#runtime.dataType }
  get dataReady() { return this.#runtime.dataReady }

  /** Updates a data block in place, preserving its identity and attributes. */
  setData(type: string, value: string, attrs: LocalizedText = {}) {
    this.#runtime.setData(type, value, attrs)
  }

  #slotChanged = () => this.requestUpdate()

  connectedCallback() {
    super.connectedCallback()
    warnForDeclarationClashes(this)
    this.renderRoot.addEventListener("slotchange", this.#slotChanged)
    this.#runtime.connect()
  }

  disconnectedCallback() {
    this.#runtime.disconnect()
    this.renderRoot?.removeEventListener("slotchange", this.#slotChanged)
    super.disconnectedCallback()
  }
}
