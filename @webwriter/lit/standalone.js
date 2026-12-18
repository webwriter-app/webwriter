var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __reExport = (target, mod, secondTarget) => (__copyProps(target, mod, "default"), secondTarget && __copyProps(secondTarget, mod, "default"));

// widget-drawer.ts
import { LitElement, css, html, nothing } from "lit";
import { live } from "lit/directives/live.js";

// widget-option-controls.ts
import { renderWidgetOptionField, renderWidgetOptions } from "@webwriter/widget/widget-option-controls";

// widget-option-controls.styles.ts
import { widgetOptionControlStyles } from "@webwriter/widget/widget-option-controls";

// widget-options.ts
var widget_options_exports = {};
__reExport(widget_options_exports, widget_options_star);
import * as widget_options_star from "@webwriter/widget/widget-options";

// ../widget/widget-data-block.js
var javaScriptMimeTypes = /* @__PURE__ */ new Set([
  "application/ecmascript",
  "application/javascript",
  "application/x-ecmascript",
  "application/x-javascript",
  "text/ecmascript",
  "text/javascript",
  "text/javascript1.0",
  "text/javascript1.1",
  "text/javascript1.2",
  "text/javascript1.3",
  "text/javascript1.4",
  "text/javascript1.5",
  "text/jscript",
  "text/livescript",
  "text/x-ecmascript",
  "text/x-javascript"
]);
function isDataBlockType(type) {
  const essence = type.split(";")[0].trim().toLowerCase();
  return /^[^\s/]+\/[^\s/]+$/.test(essence) && !javaScriptMimeTypes.has(essence);
}
function isDataBlock(element) {
  return element.namespaceURI === "http://www.w3.org/1999/xhtml" && element.localName === "script" && !element.hasAttribute("src") && isDataBlockType(element.getAttribute("type") ?? "");
}
function isScopedWidgetDataType(type) {
  return type === "application/json";
}
function isScopedWidgetDataBlock(element) {
  return !!element && isDataBlock(element) && element.getAttribute("slot") === "data" && isScopedWidgetDataType(element.getAttribute("type"));
}
function scopedWidgetDataBlocks(widget) {
  const blocks = /* @__PURE__ */ new Map();
  for (const child of widget.children) {
    if (!isScopedWidgetDataBlock(child)) continue;
    const scope = child.getAttribute("data-scope");
    if (!blocks.has(scope)) blocks.set(scope, child);
  }
  return blocks;
}
function scopedWidgetDataBlock(widget) {
  const blocks = scopedWidgetDataBlocks(widget);
  return blocks.get(null) ?? blocks.values().next().value;
}

// widget-result-storage.ts
var WidgetResultConflict = class extends Error {
  constructor() {
    super("A newer result is already saved.");
  }
};
function isWidgetResultType(type) {
  return isScopedWidgetDataType(type);
}
function validateWidgetResult(result) {
  if (!isWidgetResultType(result.type)) throw new TypeError("Widget results require application/json");
  if (result.text.trim()) JSON.parse(result.text);
}
var BrowserWidgetResultStorage = class {
  constructor(storage, key) {
    this.storage = storage;
    this.key = key;
  }
  async load(signal) {
    signal.throwIfAborted();
    const revision = this.storage.getItem(this.key);
    if (revision === null) return null;
    const result = JSON.parse(revision);
    if (!isWidgetResultType(result?.type) || typeof result.text !== "string") throw new Error("The browser result is invalid.");
    return { type: result.type, text: result.text, revision };
  }
  async save(result, revision, signal) {
    signal.throwIfAborted();
    if (this.storage.getItem(this.key) !== revision) throw new WidgetResultConflict();
    const next = JSON.stringify(result);
    this.storage.setItem(this.key, next);
    return next;
  }
};
function widgetResultEndpoint(input, base) {
  const url = new URL(input, base);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error("Enter an HTTP or HTTPS endpoint without credentials or a fragment.");
  }
  return url;
}
function strongETag(response) {
  const value = response.headers.get("ETag");
  return value && /^"[!#-~\u0080-\u00ff]*"$/.test(value) ? value : null;
}
var HttpWidgetResultStorage = class {
  constructor(endpoint, request = globalThis.fetch.bind(globalThis)) {
    this.request = request;
    this.endpoint = widgetResultEndpoint(endpoint.href, endpoint.href);
  }
  endpoint;
  fetch(init, signal) {
    return this.request(this.endpoint.href, {
      ...init,
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15e3)])
    });
  }
  async load(signal) {
    const response = await this.fetch({ method: "GET", headers: { Accept: "application/json" } }, signal);
    if (response.status === 404) return null;
    if (response.status !== 200) throw new Error(`Could not load the remote result (HTTP ${response.status}).`);
    const type = response.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase();
    if (!isWidgetResultType(type)) throw new Error("The endpoint must return a JSON result.");
    const revision = strongETag(response);
    if (!revision) throw new Error("The endpoint must return a strong ETag.");
    return { type, text: await response.text(), revision };
  }
  async save(result, revision, signal) {
    const response = await this.fetch({
      method: "PUT",
      headers: { "Content-Type": result.type, ...revision === null ? { "If-None-Match": "*" } : { "If-Match": revision } },
      body: result.text
    }, signal);
    if (response.status === 412) throw new WidgetResultConflict();
    if (![200, 201, 204].includes(response.status)) throw new Error(`Could not save the remote result (HTTP ${response.status}).`);
    const next = strongETag(response);
    if (next) return next;
    const stored = await this.load(signal);
    if (stored?.type === result.type && stored.text === result.text) return stored.revision;
    throw new WidgetResultConflict();
  }
};
function widgetResultKey(widget) {
  const path = [];
  for (let node = widget; node; ) {
    const root = node.getRootNode();
    if (node.id && Array.from(root.querySelectorAll("[id]")).filter((element) => element.id === node.id).length === 1) {
      path.unshift(`#${node.id}`);
    } else {
      const siblings = node.parentNode?.children;
      path.unshift(`${node.localName}:${siblings ? Array.from(siblings).indexOf(node) : 0}`);
    }
    if (node.parentElement && !path[0].startsWith("#")) node = node.parentElement;
    else node = "host" in root ? root.host : null;
  }
  const { origin, pathname, search } = new URL(widget.ownerDocument.URL);
  return `webwriter:widget-result:${JSON.stringify([origin, pathname, search, path])}`;
}

// widget-result-binding.ts
var WidgetResultBinding = class {
  constructor(block, type, defaults, storage, update) {
    this.block = block;
    this.type = type;
    this.defaults = defaults;
    this.storage = storage;
    this.update = update;
    this.widget = block.parentElement;
    this.setting = this.widget.getAttribute("standalone")?.trim() ?? null;
    this.loadBase = this.observed = this.saved = block.textContent ?? "";
    block.addEventListener("datarequest", this.request, { signal: this.controller.signal });
    void this.load();
  }
  controller = new AbortController();
  revision = null;
  loadBase;
  observed;
  saved;
  ready = false;
  saving = false;
  status = { state: "loading" };
  widget;
  setting;
  get current() {
    return this.widget.isConnected && (this.widget.getAttribute("standalone")?.trim() ?? null) === this.setting && scopedWidgetDataBlock(this.widget) === this.block && this.block.type === this.type;
  }
  get dirty() {
    return this.block.textContent !== (this.ready ? this.saved : this.loadBase);
  }
  request = (event) => {
    if (event.target !== this.block || event.defaultPrevented) return;
    event.preventDefault();
    this.notify(this.ready ? "datachange" : "datapending");
  };
  notify(type, detail = {}) {
    this.block.dispatchEvent(new CustomEvent(type, { bubbles: true, detail: { mode: "local", ...detail } }));
  }
  report(state, message) {
    this.status = { state, message };
    this.update(this.status);
    if (state === "loading") this.notify("datapending");
    if (state === "saving" || state === "saved" || state === "error" || state === "conflict") {
      this.notify("datapersistence", { state: state === "saving" ? "pending" : state === "saved" ? "saved" : "error", message });
    }
  }
  fail(error) {
    if (this.controller.signal.aborted) return;
    const message = error instanceof Error ? error.message : String(error);
    if (!this.ready) this.notify("dataerror", { message });
    this.report(error instanceof WidgetResultConflict ? "conflict" : "error", message);
  }
  async load() {
    const signal = this.controller.signal;
    this.report("loading");
    try {
      const stored = await this.storage.load(signal);
      if (signal.aborted || !this.current) return;
      if (stored && stored.type !== this.type) throw new Error("The saved result uses a different format.");
      if (stored) validateWidgetResult(stored);
      this.revision = stored?.revision ?? null;
      const text = stored?.text ?? this.defaults;
      this.saved = this.type === "application/json" ? text.replace(/</g, "\\u003c") : text;
      const changedDuringLoad = this.block.textContent !== this.loadBase;
      if (!changedDuringLoad && this.block.textContent !== this.saved) this.block.textContent = this.saved;
      this.observed = this.block.textContent ?? "";
      this.ready = true;
      this.notify("datachange");
      if (stored && changedDuringLoad && this.dirty) this.fail(new WidgetResultConflict());
      else {
        this.report(stored ? "saved" : "ready");
        void this.flush();
      }
    } catch (error) {
      this.fail(error);
    }
  }
  changed() {
    if (!this.ready || this.controller.signal.aborted) return;
    const text = this.block.textContent ?? "";
    if (text === this.observed) return;
    this.observed = text;
    this.notify("datachange");
    if (this.status.state === "error") this.report("ready");
    void this.flush();
  }
  retry() {
    if (this.status.state !== "error") return;
    if (!this.ready) void this.load();
    else {
      this.report("ready");
      void this.flush();
    }
  }
  async flush() {
    if (!this.ready || this.saving || this.status.state === "conflict" || this.status.state === "error") return;
    const signal = this.controller.signal;
    this.saving = true;
    try {
      while (!signal.aborted && this.current && this.dirty) {
        const result = { type: this.type, text: this.block.textContent ?? "" };
        validateWidgetResult(result);
        this.report("saving");
        const revision = await this.storage.save(result, this.revision, signal);
        if (signal.aborted || !this.current) return;
        this.revision = revision;
        this.saved = result.text;
      }
      if (!signal.aborted && this.status.state === "saving") this.report("saved");
    } catch (error) {
      this.fail(error);
    } finally {
      this.saving = false;
    }
  }
  destroy() {
    this.controller.abort();
    this.notify("datarelease");
  }
};

// widget-drawer.ts
var authoredDefaults = /* @__PURE__ */ new WeakMap();
var browser = { kind: "browser" };
var WidgetDrawer = class extends LitElement {
  static properties = {
    widget: { attribute: false },
    storageFor: { attribute: false }
  };
  static styles = [widgetOptionControlStyles, css`
    :host { display: block; min-inline-size: 0; font: 0.875rem/1.4 system-ui, sans-serif; color: #263548; }
    details { min-inline-size: 0; }
    .drawer { border: 1px solid #c5ccd5; border-radius: .4rem; background: #fff; }
    .drawer > summary { cursor: pointer; padding: .45rem .65rem; font-weight: 600; }
    .contents { display: grid; gap: .65rem; padding: 0 .65rem .65rem; }
    .widget-options { min-width: 0; }
    .develop-field { display: grid; gap: .3rem; min-width: 0; }
    .develop-field.widget-option-checkbox { display: flex; }
    .develop-field-label, .storage-controls label { font-weight: 600; }
    .develop-field-help { color: #4f6075; font-size: .75rem; }
    .widget-option-group { font-size: inherit; }
    .widget-options .widget-option-field :is(input:not([type="checkbox"], [type="radio"], [type="range"]), textarea),
    input, select, button { font: inherit; }
    select, #storage-url, button {
      box-sizing: border-box; max-inline-size: 100%; min-inline-size: 0; padding: .22rem .4rem;
      border: 1px solid #c5ccd5; border-radius: .25rem; background: #fff; color: inherit;
    }
    button { cursor: pointer; white-space: normal; overflow-wrap: anywhere; }
    button:disabled { cursor: default; opacity: .55; }
    :is(button, input, select, summary):focus-visible { outline: 2px solid #3977c7; outline-offset: 2px; }
    .widget-action { width: 100%; }
    .widget-action[data-intent="danger"], .error { color: #a72c25; }
    .choice-group { display: flex; flex-wrap: wrap; gap: .25rem; }
    .choice-group > * { flex: 1 1 auto; }
    .storage-controls {
      display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: .3rem .5rem;
      min-width: 0; border-top: 1px solid #dce3ec; padding-block-start: .5rem;
    }
    .storage-endpoint { grid-column: 1 / -1; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: .3rem; }
    .widget-option-value > input[type="color"] { flex: 0 1 auto; inline-size: 3rem; }
    @media print { :host { display: none; } }
  `];
  target;
  observer;
  setting;
  identity;
  key;
  destination;
  draftKind = "browser";
  draftUrl = "";
  binding;
  defaults;
  status;
  running;
  actionError;
  fileSelection;
  connectedCallback() {
    super.connectedCallback();
    this.requestUpdate();
  }
  disconnectedCallback() {
    this.detach();
    super.disconnectedCallback();
  }
  willUpdate(changes) {
    if (this.isConnected && this.target !== this.widget) {
      this.detach();
      this.target = this.widget;
      if (this.target) {
        this.target.addEventListener("optionschange", this.optionsChanged);
        this.observer = new MutationObserver((records) => {
          const widget = this.target;
          if (!records.some(({ target }) => target === widget || target.parentNode === widget || this.binding?.block.contains(target))) return;
          this.sync();
          this.requestUpdate();
        });
        this.observer.observe(this.target, { attributes: true, characterData: true, childList: true, subtree: true });
      }
    }
    if (changes.has("storageFor") && this.binding) {
      this.binding.destroy();
      this.binding = void 0;
      this.status = void 0;
    }
    this.sync();
  }
  optionsChanged = (event) => {
    if (event.target === this.target) this.requestUpdate();
  };
  detach() {
    this.observer?.disconnect();
    this.observer = void 0;
    this.target?.removeEventListener("optionschange", this.optionsChanged);
    this.target = void 0;
    this.reset();
  }
  reset() {
    this.binding?.destroy();
    this.binding = void 0;
    this.defaults = void 0;
    this.status = void 0;
    this.running = void 0;
    this.fileSelection = void 0;
    this.actionError = void 0;
    this.setting = void 0;
    this.key = void 0;
    this.destination = void 0;
  }
  active(widget = this.target) {
    return !!widget && widget === this.target && this.isConnected && widget.isConnected && widget.hasAttribute("standalone");
  }
  get preferenceKey() {
    return `${this.key}:destination:${this.setting}`;
  }
  browserStorage() {
    const storage = this.ownerDocument.defaultView?.localStorage;
    if (!storage) throw new Error("Browser storage is unavailable.");
    return storage;
  }
  endpoint(url) {
    if (!url.trim()) throw new Error("Enter a storage endpoint.");
    return widgetResultEndpoint(url.trim(), this.ownerDocument.baseURI).href;
  }
  sync() {
    const widget = this.target;
    if (!this.active(widget)) {
      if (this.setting !== void 0) this.reset();
      return;
    }
    const setting = widget.getAttribute("standalone").trim();
    const identity = widget.id;
    if (setting !== this.setting || identity !== this.identity) {
      this.binding?.destroy();
      this.binding = void 0;
      this.status = void 0;
      this.setting = setting;
      this.identity = identity;
      this.key = widgetResultKey(widget);
      let preference = null;
      try {
        preference = this.browserStorage().getItem(this.preferenceKey);
      } catch {
      }
      const url = preference ?? setting;
      this.draftKind = url ? "http" : "browser";
      this.draftUrl = url || setting;
      try {
        this.destination = url ? { kind: "http", url: this.endpoint(url) } : browser;
        if (this.destination.kind === "http") this.draftUrl = this.destination.url;
      } catch {
        this.destination = void 0;
      }
    }
    const block = scopedWidgetDataBlock(widget);
    const type = block?.type;
    if (this.binding && (this.binding.block !== block || this.binding.type !== type)) {
      this.binding.destroy();
      this.binding = void 0;
      this.status = void 0;
    }
    if (!block || !isWidgetResultType(type)) {
      this.defaults = void 0;
      return;
    }
    if (this.defaults?.block !== block || this.defaults.type !== type) {
      const savedDefaults = authoredDefaults.get(block);
      const defaults = savedDefaults?.type === type ? savedDefaults : { type, text: block.textContent ?? "" };
      authoredDefaults.set(block, defaults);
      this.defaults = { block, ...defaults };
    }
    if (!this.binding && this.destination && !this.status) this.bind(block, type);
    this.binding?.changed();
  }
  bind(block, type) {
    if (!this.destination || !this.defaults || !this.key) return;
    try {
      const storage = this.storageFor?.(this.destination, this.key) ?? (this.destination.kind === "browser" ? new BrowserWidgetResultStorage(this.browserStorage(), this.key) : new HttpWidgetResultStorage(new URL(this.destination.url)));
      this.binding = new WidgetResultBinding(block, type, this.defaults.text, storage, (status) => {
        this.status = status;
        this.requestUpdate();
      });
    } catch (error) {
      this.status = { state: "error", message: this.message(error) };
      block.dispatchEvent(new CustomEvent("datapersistence", {
        bubbles: true,
        detail: { state: "error", mode: "local", message: this.status.message }
      }));
    }
  }
  chooseStorage = (event) => {
    const kind = event.currentTarget.value;
    if (kind === "http") this.draftKind = "http";
    else if (this.switchStorage(browser)) this.draftKind = "browser";
    this.requestUpdate();
  };
  applyStorage = (event) => {
    event.preventDefault();
    const input = event.currentTarget.querySelector("#storage-url");
    if (!input) return;
    let url;
    try {
      url = this.endpoint(input.value);
    } catch (error) {
      input.setCustomValidity(this.message(error));
      input.reportValidity();
      return;
    }
    if (this.switchStorage({ kind: "http", url })) this.draftUrl = url;
    this.requestUpdate();
  };
  switchStorage(destination) {
    if (this.status?.state === "saving") return false;
    if (destination.kind === this.destination?.kind && (destination.kind === "browser" || this.destination.kind === "http" && this.destination.url === destination.url)) {
      if (this.status?.state === "error") {
        if (this.binding) this.binding.retry();
        else {
          this.status = void 0;
          this.sync();
        }
      }
      return true;
    }
    if (this.binding?.dirty && !this.confirm("Switch storage and discard the unsaved result?")) return false;
    this.binding?.destroy();
    this.binding = void 0;
    this.status = void 0;
    this.destination = destination;
    try {
      this.browserStorage().setItem(this.preferenceKey, destination.kind === "http" ? destination.url : "");
    } catch {
    }
    this.sync();
    return true;
  }
  /** The widget's own message, or a generic one for a failure without a message. */
  message(error) {
    const message = error instanceof Error ? error.message : String(error ?? "");
    return message.trim() ? message : "The action could not be completed.";
  }
  confirm(text) {
    return this.ownerDocument.defaultView?.confirm?.(text) === true;
  }
  locale(widget) {
    return widget.closest("[lang]")?.getAttribute("lang") ?? widget.ownerDocument.documentElement.lang ?? "en";
  }
  option(widget, name, declaration) {
    const option = (0, widget_options_exports.readWidgetOption)(widget, name, declaration, this.locale(widget));
    return (0, widget_options_exports.widgetReferenceOption)(
      widget,
      option,
      widget.getRootNode(),
      (element) => element.namespaceURI === "http://www.w3.org/1999/xhtml" && element.localName.includes("-") && element.matches(":defined")
    );
  }
  setOption = (name, value) => {
    const widget = this.target;
    if (!this.active(widget)) return;
    const declarations = (0, widget_options_exports.widgetControls)(widget).fields;
    if (!Object.hasOwn(declarations, name)) return;
    const option = this.option(widget, name, declarations[name]);
    if (option.hidden || option.disabled || option.readOnly || !(0, widget_options_exports.validWidgetOptionValue)(option, value, widget)) {
      this.requestUpdate();
      return;
    }
    try {
      if (option.attribute === null) widget[name] = value;
      else {
        const attribute = option.attribute.toLowerCase();
        if (attribute.startsWith("on") || ["srcdoc", "style", "class", "is", "contenteditable", "spellcheck", "data-webwriter-editor-only", "standalone"].includes(attribute)) {
          throw new TypeError(`The ${attribute} attribute cannot be set as an option.`);
        }
        const text = (0, widget_options_exports.widgetOptionAttributeValue)(option.type, value, option.multiple, option.inverted);
        if (text === null) widget.removeAttribute(option.attribute);
        else {
          const url = text.toLowerCase().replace(/[\u0000-\u0020]/g, "");
          if (["href", "src", "xlink:href", "action", "formaction", "poster", "cite", "data"].includes(attribute) && /^(?:javascript:|vbscript:|data:(?:text\/html|image\/svg\+xml))/.test(url)) throw new TypeError("The option contains an unsafe URL.");
          widget.setAttribute(option.attribute, text);
        }
      }
      this.actionError = void 0;
    } catch (error) {
      this.actionError = { name: "", message: this.message(error) };
    }
    this.requestUpdate();
  };
  action(widget, name) {
    const declarations = (0, widget_options_exports.widgetControls)(widget).buttons;
    const method = Object.hasOwn(declarations, name) ? (0, widget_options_exports.widgetMethod)(widget, name) : void 0;
    return method ? { method, state: (0, widget_options_exports.widgetActionState)(name, declarations[name], this.locale(widget)) } : void 0;
  }
  async run(name, operation) {
    if (this.running) return;
    const invocation = this.running = Symbol();
    this.actionError = void 0;
    this.requestUpdate();
    try {
      await operation();
    } catch (error) {
      if (this.running === invocation) this.actionError = { name, message: this.message(error) };
    } finally {
      if (this.running === invocation) {
        this.running = void 0;
        this.requestUpdate();
      }
    }
  }
  invoke = (name) => {
    const widget = this.target;
    if (!this.active(widget) || this.running || this.fileSelection) return;
    const action = this.action(widget, name);
    if (!action || action.state.hidden || action.state.disabled) return;
    if (action.state.confirm && !this.confirm(action.state.confirm)) return;
    const invoke = async (files) => {
      const current = this.action(widget, name);
      if (!this.active(widget) || current?.method !== action.method || !(0, widget_options_exports.widgetActionAvailable)(action.state, current.state)) return;
      if (files && !current.state.multiple && files.length !== 1) return;
      await this.run(name, async () => {
        const invocation = this.running;
        if (files?.some((file) => !(0, widget_options_exports.acceptsWidgetFile)(file, current.state.accept))) {
          throw new TypeError("Choose a file matching " + current.state.accept + ".");
        }
        const before = files && widget.outerHTML;
        const result = await (files ? action.method.call(widget, files) : action.method.call(widget));
        if (this.running !== invocation || !this.active(widget)) return;
        if (files && (result === null || result === false)) throw new Error("The file could not be imported into the selected widget.");
        const view = widget.ownerDocument.defaultView;
        if (files && typeof result === "function" || result instanceof view.File) {
          const latest = this.action(widget, name);
          if (latest?.method !== action.method || !(0, widget_options_exports.widgetActionAvailable)(action.state, latest.state) || before && widget.outerHTML !== before) throw new Error("The widget changed before the file action finished.");
          if (typeof result === "function") result.call(widget);
          else {
            const url = view.URL.createObjectURL(result);
            const link = widget.ownerDocument.createElement("a");
            link.href = url;
            link.download = result.name;
            link.click();
            view.setTimeout(() => view.URL.revokeObjectURL(url), 1e3);
          }
        }
      });
    };
    if (action.state.type === "file") this.pick({ accept: action.state.accept ?? "", multiple: action.state.multiple, select: invoke });
    else void invoke();
  };
  pick(selection) {
    const input = this.renderRoot.querySelector("input[type=file]");
    input.accept = selection.accept;
    input.multiple = selection.multiple === true;
    input.value = "";
    this.fileSelection = selection;
    try {
      input.click();
    } catch (error) {
      this.fileSelection = void 0;
      this.actionError = { name: "", message: this.message(error) };
    }
    this.requestUpdate();
  }
  filePicked = (event) => {
    const selection = this.fileSelection;
    this.fileSelection = void 0;
    this.requestUpdate();
    if (!selection || event.type === "cancel") return;
    const files = Array.from(event.currentTarget.files ?? []);
    if (files.length) void selection.select(files);
  };
  renderActions(actions) {
    const button = (action) => html`<div class="widget-action-item">
      <button type="button" class="widget-action" data-intent=${action.intent ?? nothing}
        ?disabled=${action.disabled || this.running || this.fileSelection} @click=${() => this.invoke(action.name)}>${action.label}</button>
      ${action.description ? html`<span class="develop-field-help">${action.description}</span>` : nothing}
      ${typeof action.disabled === "string" ? html`<span class="develop-field-help">${action.disabled}</span>` : nothing}
      ${this.actionError?.name === action.name ? html`<span class="widget-action-error" role="alert">${this.actionError.message}</span>` : nothing}
    </div>`;
    return html`<div class="widget-actions">${(0, widget_options_exports.widgetActionRows)(actions).map((row) => row.length === 1 ? button(row[0]) : html`<div class="choice-group widget-action-group" role="group">${row.map(button)}</div>`)}</div>`;
  }
  renderStorage() {
    const saving = this.status?.state === "saving";
    return html`<form class="storage-controls" @submit=${this.applyStorage}>
      <label for="storage-kind">Autosave to</label>
      <select id="storage-kind" .value=${live(this.draftKind)} ?disabled=${saving} @change=${this.chooseStorage}>
        <option value="browser">This browser</option><option value="http">Remote endpoint</option>
      </select>
      ${this.draftKind === "http" ? html`<div class="storage-endpoint">
        <input id="storage-url" type="text" inputmode="url" spellcheck="false" required
          aria-label="Endpoint URL" placeholder="Endpoint URL" .value=${live(this.draftUrl)} @input=${(event) => {
      const input = event.currentTarget;
      input.setCustomValidity("");
      this.draftUrl = input.value;
    }}>
        <button type="submit" ?disabled=${saving}>Apply</button>
      </div>` : nothing}
    </form>`;
  }
  render() {
    const widget = this.target;
    if (!this.active(widget)) return nothing;
    const { fields, buttons, groups: sections } = (0, widget_options_exports.widgetControls)(widget);
    const locale = this.locale(widget);
    const options = Object.entries(fields).map(([name, declaration]) => this.option(widget, name, declaration));
    const actions = Object.entries(buttons).flatMap(([name, declaration]) => (0, widget_options_exports.widgetMethod)(widget, name) ? [(0, widget_options_exports.widgetActionState)(name, declaration, locale)] : []);
    const groups = Object.entries(sections).map(([name, declaration]) => (0, widget_options_exports.widgetOptionGroupState)(name, declaration, locale));
    const controls = renderWidgetOptions(
      options,
      actions,
      groups,
      (option) => renderWidgetOptionField(option, this.setOption),
      (actions2) => this.renderActions(actions2)
    );
    if (controls === nothing && !this.defaults) return nothing;
    return html`<details class="drawer" part="drawer">
      <summary part="summary">Widget settings</summary>
      <div class="contents">
        ${controls}
        ${this.running ? html`<span role="status">Working…</span>` : nothing}
        ${this.actionError && !actions.some((action) => action.name === this.actionError?.name) ? html`<p class="error" role="alert">${this.actionError.message}</p>` : nothing}
        ${this.defaults ? this.renderStorage() : nothing}
      </div>
    </details>
    <input type="file" hidden @change=${this.filePicked} @cancel=${this.filePicked}>`;
  }
};
export {
  BrowserWidgetResultStorage,
  HttpWidgetResultStorage,
  WidgetDrawer,
  WidgetResultConflict,
  widgetResultEndpoint
};
