var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __reExport = (target, mod, secondTarget) => (__copyProps(target, mod, "default"), secondTarget && __copyProps(secondTarget, mod, "default"));

// index.ts
var index_exports = {};
__export(index_exports, {
  LitElementWw: () => LitElementWw,
  effectAccepts: () => effectAccepts,
  hasShape: () => hasShape,
  isBoolean: () => isBoolean,
  isDataBlockType: () => isDataBlockType,
  isNumber: () => isNumber,
  isSeries: () => isSeries,
  isString: () => isString,
  isTable: () => isTable,
  renderWidgetOptionField: () => renderWidgetOptionField,
  renderWidgetOptions: () => renderWidgetOptions,
  requestMedia: () => requestMedia2,
  widgetInternals: () => widgetInternals,
  widgetOptionControlStyles: () => widgetOptionControlStyles,
  withStatePreservingMoves: () => withStatePreservingMoves
});
import { LitElement, adoptStyles } from "lit";
import { SignalWatcher } from "@lit-labs/signals";
import { DECLARATION_NAMES } from "@webwriter/widget/base";
import {
  WidgetRuntime,
  widgetLanguage,
  widgetRuntimeAttributes
} from "@webwriter/widget";
import {
  requestMedia as requestMedia2,
  widgetInternals,
  withStatePreservingMoves
} from "@webwriter/widget";

// widget-option-controls.ts
import { renderWidgetOptionField, renderWidgetOptions } from "@webwriter/widget/widget-option-controls";

// widget-option-controls.styles.ts
import { widgetOptionControlStyles } from "@webwriter/widget/widget-option-controls";

// widget-options.ts
var widget_options_exports = {};
__reExport(widget_options_exports, widget_options_star);
import * as widget_options_star from "@webwriter/widget/widget-options";

// index.ts
__reExport(index_exports, widget_options_exports);
export * from "@lit-labs/signals";
import {
  isNumber,
  isString,
  isBoolean,
  isSeries,
  isTable,
  hasShape,
  effectAccepts
} from "@webwriter/widget";
import {
  isDataBlockType
} from "@webwriter/widget";
var registries = /* @__PURE__ */ new WeakMap();
var warnedDeclarations = /* @__PURE__ */ new WeakMap();
function warnForDeclarationClashes(widget) {
  const location = widget.ownerDocument.defaultView?.location;
  if (!("litIssuedWarnings" in globalThis) && !["localhost", "127.0.0.1", "[::1]"].includes(location?.hostname ?? "")) return;
  const owner = widget.constructor;
  let warned = warnedDeclarations.get(owner);
  if (!warned) warnedDeclarations.set(owner, warned = /* @__PURE__ */ new Set());
  const own = widget;
  const isMap = (value) => {
    if (!value || typeof value !== "object") return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  };
  for (const name of DECLARATION_NAMES) {
    if (warned.has(name)) continue;
    let valid;
    try {
      const value = own[name];
      valid = name === "data" ? !Object.hasOwn(widget, name) : value === void 0 || (name === "localize" ? typeof value?.getLocale === "function" && typeof value?.setLocale === "function" : isMap(value) && Object.values(value).every(isMap));
    } catch {
      valid = false;
    }
    if (!valid) {
      warned.add(name);
      console.warn(`<${widget.localName}> uses "${name}" for a value that conflicts with the WebWriter widget API.`);
    }
  }
}
var LitElementWw = class extends SignalWatcher(LitElement) {
  // Wider than CustomElementConstructor: component libraries type properties such as
  // `autocorrect` differently from the DOM library, and their classes have to fit here.
  static scopedElements = {};
  static dataType = void 0;
  localize;
  /** One native registry per concrete widget class, shared by its instances. */
  get registry() {
    const constructor = this.constructor;
    let registry = registries.get(constructor);
    if (!registry) {
      registry = new CustomElementRegistry();
      for (const [name, element] of Object.entries(constructor.scopedElements)) registry.define(name, element);
      registries.set(constructor, registry);
    }
    return registry;
  }
  createRenderRoot() {
    const constructor = this.constructor;
    const registry = this.registry;
    const root = this.shadowRoot ?? this.attachShadow({ ...constructor.shadowRootOptions, customElementRegistry: registry });
    adoptStyles(root, constructor.elementStyles);
    this.renderOptions.renderBefore ??= root.firstChild;
    const customElementRegistry = root.customElementRegistry;
    this.renderOptions.creationScope = {
      importNode: (node, deep) => this.ownerDocument.importNode(node, { customElementRegistry, selfOnly: !deep })
    };
    return root;
  }
  get editable() {
    return this.isContentEditable;
  }
  /** An explicit lang="" stops inheritance. Inherited values stay off the DOM. */
  get lang() {
    return widgetLanguage(this);
  }
  set lang(value) {
    if (value === null || value === void 0) this.removeAttribute("lang");
    else this.setAttribute("lang", value);
  }
  static get observedAttributes() {
    return [.../* @__PURE__ */ new Set([...super.observedAttributes, ...widgetRuntimeAttributes])];
  }
  attributeChangedCallback(name, oldValue, value) {
    super.attributeChangedCallback(name, oldValue, value);
    this.#runtime.attributeChanged(name, oldValue, value);
  }
  #runtime = new WidgetRuntime(this, {
    language: () => this.lang,
    editable: () => this.editable,
    update: (name, previous) => {
      if (name === "editable" || name === "data" || name === "lang") this.requestUpdate(name, previous);
      else this.requestUpdate();
      if (name === "lang" && this.isConnected && this.localize) {
        const failed = (error) => {
          this.dispatchEvent(new CustomEvent("localizationerror", { detail: { error } }));
          this.requestUpdate();
        };
        try {
          void Promise.resolve(this.localize.setLocale(this.lang)).then(() => this.requestUpdate(), failed);
        } catch (error) {
          failed(error);
        }
      }
    }
  });
  get widgetRuntime() {
    return this.#runtime;
  }
  get data() {
    return this.#runtime.data;
  }
  set data(value) {
    this.setData(this.dataType ?? "text/plain", value ?? "");
  }
  get dataType() {
    return this.#runtime.dataType;
  }
  get dataReady() {
    return this.#runtime.dataReady;
  }
  /** Updates a data block in place, preserving its identity and attributes. */
  setData(type, value, attrs = {}) {
    this.#runtime.setData(type, value, attrs);
  }
  #slotChanged = () => this.requestUpdate();
  connectedCallback() {
    super.connectedCallback();
    warnForDeclarationClashes(this);
    this.renderRoot.addEventListener("slotchange", this.#slotChanged);
    this.#runtime.connect();
  }
  disconnectedCallback() {
    this.#runtime.disconnect();
    this.renderRoot?.removeEventListener("slotchange", this.#slotChanged);
    super.disconnectedCallback();
  }
};
export {
  LitElementWw,
  effectAccepts,
  hasShape,
  isBoolean,
  isDataBlockType,
  isNumber,
  isSeries,
  isString,
  isTable,
  renderWidgetOptionField,
  renderWidgetOptions,
  requestMedia2 as requestMedia,
  widgetInternals,
  widgetOptionControlStyles,
  withStatePreservingMoves
};
