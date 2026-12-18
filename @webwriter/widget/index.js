// widget-data-block.js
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
function isWidgetDataScope(value) {
  return value === "individual" || value === "group" || value === "all";
}
function widgetDataScope(widget, block, policy) {
  const scope = block?.getAttribute("data-scope") ?? policy ?? widget.getAttribute("data-scope") ?? "individual";
  return isWidgetDataScope(scope) ? scope : null;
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
function widgetDataBlock(widget) {
  return scopedWidgetDataBlock(widget) ?? Array.from(widget.children).find((child) => isDataBlock(child) && child.getAttribute("slot") !== "solution" && child.getAttribute("slot") !== "data") ?? null;
}

// options.ts
function requestMedia(host, options) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const event = new CustomEvent("ww-request-media", {
      bubbles: true,
      composed: true,
      cancelable: true,
      detail: {
        media: options?.media,
        accept: options?.accept,
        resolve: finish
      }
    });
    host.dispatchEvent(event);
    if (!event.defaultPrevented) finish(null);
  });
}

// shapes.ts
var isNumber = (value) => typeof value === "number" && Number.isFinite(value);
var isString = (value) => typeof value === "string";
var isBoolean = (value) => typeof value === "boolean";
var isSeries = (value) => Array.isArray(value) && value.every(isNumber);
var isTable = (value) => {
  if (!value || typeof value !== "object") return false;
  const { columns, rows } = value;
  return Array.isArray(columns) && columns.every(isString) && Array.isArray(rows) && rows.every((row) => Array.isArray(row) && row.every((cell) => cell === null || isString(cell) || isNumber(cell)));
};
var guards = { number: isNumber, string: isString, boolean: isBoolean, series: isSeries, table: isTable };
function hasShape(shape, value) {
  return Object.hasOwn(guards, shape) && guards[shape](value);
}
function effectAccepts(effect, shape) {
  const { accepts } = effect;
  if (!Array.isArray(accepts) || !accepts.length) return true;
  return typeof shape === "string" && accepts.includes(shape);
}

// index.ts
var offlineAssets = /* @__PURE__ */ new WeakMap();
function assetURL(url, owner = document) {
  const href = new URL(url).href;
  const manifest = owner.head?.querySelector('script#webwriter-offline-assets[type="application/json"]');
  if (!manifest) return href;
  let assets = offlineAssets.get(manifest);
  if (!assets) {
    assets = JSON.parse(manifest.textContent ?? "{}");
    offlineAssets.set(manifest, assets);
  }
  const embedded = assets[href];
  if (typeof embedded !== "string" || !embedded.startsWith("data:")) {
    throw new Error(`Asset is unavailable in Offline HTML: ${href}`);
  }
  return embedded;
}
var internals = /* @__PURE__ */ new WeakMap();
function widgetInternals(host, existing) {
  const current = internals.get(host);
  if (current) {
    if (existing && existing !== current) throw new TypeError("The widget already has different internals");
    return current;
  }
  const value = existing ?? host.attachInternals();
  internals.set(host, value);
  return value;
}
var contextFollowers = /* @__PURE__ */ new WeakMap();
var dataEvents = ["datapending", "datachange", "dataerror", "datarelease"];
var widgetRuntimeAttributes = ["contenteditable", "lang", "data-scope", "id"];
function widgetLanguage(host) {
  for (let node = host; node; ) {
    const source = node.closest("[lang]");
    if (source) return source.getAttribute("lang") ?? "";
    const root = node.getRootNode();
    node = root instanceof ShadowRoot ? root.host : null;
  }
  return "";
}
var WidgetRuntime = class {
  constructor(host, callbacks = {}) {
    this.host = host;
    this.callbacks = callbacks;
    const names = host.constructor.observedAttributes ?? [];
    this.#attributes = [...new Set(names)].filter((name) => !widgetRuntimeAttributes.includes(name) && !callbacks.frameworkAttributes?.includes(name));
  }
  #attributes;
  #observedDocument;
  #language;
  #editable;
  #listeners = /* @__PURE__ */ new Set();
  #snapshots = /* @__PURE__ */ new Map();
  get lang() {
    return this.callbacks.language?.() ?? widgetLanguage(this.host);
  }
  get editable() {
    return this.callbacks.editable?.() ?? this.host.isContentEditable;
  }
  /** Pass a data-scope override to read that block. Snapshots are stable until an observed value changes. */
  getSnapshot = (scope) => {
    const dataBlock = scope ? scopedWidgetDataBlocks(this.host).get(scope) ?? null : this.dataBlock;
    const state = this.#current(dataBlock);
    const previous = this.#snapshots.get(scope);
    const attributes = Object.fromEntries(this.#attributes.map((name) => [name, this.host.getAttribute(name)]));
    const sameAttributes = previous && Object.keys(attributes).length === Object.keys(previous.attributes).length && Object.entries(attributes).every(([name, value]) => previous.attributes[name] === value);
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
      members: state?.identity.members
    };
    if (previous && Object.entries(next).every(([key, value]) => previous[key] === value)) return previous;
    this.#snapshots.set(scope, Object.freeze(next));
    return next;
  };
  /** Subscribe to host updates and return an unsubscribe function. */
  subscribe = (listener) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };
  #publish(name, previous) {
    this.callbacks.update?.(name, previous);
    this.#listeners.forEach((listener) => listener());
  }
  attributeChanged(name, oldValue, value) {
    if (oldValue === value) return;
    if (name === "lang" || name === "contenteditable") {
      this.contextChanged();
    } else if (name === "data-scope" || name === "id") {
      if (this.host.isConnected) this.#syncData();
    } else if (this.#attributes.includes(name)) this.#publish(name, oldValue);
  }
  contextChanged() {
    const language = this.lang, editable = this.editable;
    if (language !== this.#language) {
      const before = this.#language;
      this.#language = language;
      this.#publish("lang", before);
    }
    if (editable !== this.#editable) {
      const before = this.#editable;
      this.#editable = editable;
      this.#publish("editable", before);
    }
  }
  get dataBlock() {
    return widgetDataBlock(this.host);
  }
  #scope(block) {
    const override = block?.getAttribute("data-scope");
    return JSON.stringify([
      this.host.ownerDocument.documentElement.id,
      this.host.id,
      block?.type,
      block?.getAttribute("slot"),
      override,
      override ?? this.host.getAttribute("data-scope"),
      ...Array.from(this.host.childNodes).filter((node) => node.nodeType === 7 && node.nodeName === "ww-grouping").map((node) => node.nodeValue)
    ]);
  }
  get data() {
    return this.dataBlock?.textContent ?? null;
  }
  set data(value) {
    this.setData(this.dataType ?? "text/plain", value ?? "");
  }
  get dataType() {
    return this.dataBlock?.type ?? this.host.constructor.dataType;
  }
  #states = /* @__PURE__ */ new Map();
  #syncing = false;
  #firstBlock;
  #contentObserver;
  /** False while the current participant scope is loading or unavailable. */
  get dataReady() {
    return this.#isDataReady(this.dataBlock);
  }
  #current(block) {
    const state = this.#states.get(block);
    return state && state.scope === this.#scope(block) ? state : void 0;
  }
  #isDataReady(block, state = this.#current(block)) {
    return this.host.isConnected && (!isScopedWidgetDataBlock(block) || !!state?.ready);
  }
  #state(block) {
    const scope = this.#scope(block);
    const current = this.#states.get(block);
    if (current?.scope === scope) return current;
    const state = { scope, mode: "local", managed: false, ready: false, error: null, identity: {} };
    this.#states.set(block, state);
    return state;
  }
  #syncData() {
    if (!this.host.isConnected || this.#syncing) return;
    this.#syncing = true;
    try {
      const blocks = new Set(scopedWidgetDataBlocks(this.host).values());
      if (!blocks.size) blocks.add(this.dataBlock);
      const first = blocks.values().next().value;
      let changed = blocks.size !== this.#states.size || this.#firstBlock !== first;
      this.#firstBlock = first;
      for (const block of this.#states.keys()) if (!blocks.has(block)) this.#states.delete(block);
      for (const block of blocks) {
        const previous = this.#states.get(block);
        const state = this.#state(block);
        if (state !== previous) changed = true;
        if (state !== previous && isScopedWidgetDataBlock(block)) {
          const Request = this.host.ownerDocument.defaultView?.CustomEvent ?? CustomEvent;
          const request = new Request("datarequest", { bubbles: true, cancelable: true });
          if (!block.dispatchEvent(request)) state.managed = true;
        }
        if (!state.managed && state.lastText !== (block?.textContent ?? null)) {
          this.#acceptData(block, state);
          changed = true;
        }
      }
      if (changed) this.#publish("data");
    } finally {
      this.#syncing = false;
    }
  }
  #acceptData(block, state) {
    state.ready = true;
    state.lastText = block?.textContent ?? null;
    state.error = null;
  }
  #dataEvent = (event) => {
    const block = event.target;
    if (!this.host.isConnected || block?.parentElement !== this.host || !isScopedWidgetDataBlock(block) || scopedWidgetDataBlocks(this.host).get(block.getAttribute("data-scope")) !== block) return;
    if (event.type === "datarelease") {
      this.#states.delete(block);
      this.#syncData();
      return;
    }
    const detail = event.detail;
    const state = this.#state(block);
    state.managed = true;
    if (detail?.mode) state.mode = detail.mode;
    else if (state.mode === "local") state.mode = widgetDataScope(this.host, block) ?? "local";
    if (event.type === "datachange") {
      const { scopeId, participantId, members } = detail ?? {};
      const previous = state.identity.members;
      const sameMembers = previous && members && previous.length === members.length && previous.every((id, i) => id === members[i]);
      state.identity = { scopeId, participantId, members: sameMembers ? previous : members && Object.freeze([...members]) };
      this.#acceptData(block, state);
    } else {
      if (event.type === "datapending") {
        state.ready = false;
        state.identity = {};
        state.error = null;
      } else {
        state.error = new Error(detail?.message ?? "Widget data is unavailable");
      }
    }
    if (!this.#syncing) this.#publish("data");
  };
  /** Updates a data block in place. Pass {"data-scope": "individual"} to target
   * an explicit override. A managed block must be ready before a write. */
  setData(type, value, attrs = {}) {
    if (!isDataBlockType(type)) throw new TypeError(`'${type}' is not a data block type`);
    if (Object.keys(attrs).some((name) => name.toLowerCase() === "src")) throw new TypeError("Data blocks cannot have src");
    this.#syncData();
    const scope = Object.entries(attrs).find(([name]) => name.toLowerCase() === "data-scope")?.[1];
    if (scope !== void 0 && !isWidgetDataScope(scope)) throw new TypeError("Unknown widget data-scope");
    const old = scope ? scopedWidgetDataBlocks(this.host).get(scope) : this.dataBlock;
    const slot = Object.entries(attrs).find(([name]) => name.toLowerCase() === "slot")?.[1] ?? old?.getAttribute("slot");
    if (slot === "data" && type !== "application/json") throw new TypeError("Widget data requires application/json");
    if (scope && !old) throw new DOMException("Missing widget data-scope block", "InvalidStateError");
    if (old && this.#states.get(old)?.managed && !this.#isDataReady(old)) throw new DOMException("Wait for the current data scope to become ready", "InvalidStateError");
    const text = type === "application/json" ? value.replace(/</g, "\\u003c") : value;
    if (/<\/script[\s/>]/i.test(text)) throw new TypeError("Data blocks cannot contain a closing script tag");
    const block = old ?? this.host.ownerDocument.createElement("script");
    for (const [name, value2] of Object.entries(attrs)) block.setAttribute(name, value2);
    block.type = type;
    block.textContent = text;
    if (!old) this.host.append(block);
    const state = this.#current(block);
    if (state && !state.managed) this.#acceptData(block, state);
    this.#publish("data");
  }
  connect() {
    const { host } = this;
    if (this.#observedDocument) return;
    const doc = this.#observedDocument = host.ownerDocument;
    const Observer = doc.defaultView?.MutationObserver ?? MutationObserver;
    let followers = contextFollowers.get(doc);
    if (!followers) {
      const runtimes = /* @__PURE__ */ new Set();
      const observer = new Observer(() => runtimes.forEach((runtime) => runtime.contextChanged()));
      observer.observe(doc.documentElement, { attributes: true, attributeFilter: ["lang", "contenteditable"], subtree: true });
      followers = { runtimes, observer };
      contextFollowers.set(doc, followers);
    }
    followers.runtimes.add(this);
    this.#states.clear();
    this.#language = void 0;
    this.contextChanged();
    const events = doc.defaultView?.EventTarget.prototype ?? EventTarget.prototype;
    for (const type of dataEvents) events.addEventListener.call(host, type, this.#dataEvent);
    this.#contentObserver = new Observer(() => this.#syncData());
    this.#contentObserver.observe(host, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["type", "src", "slot", "data-scope"] });
    this.#syncData();
  }
  disconnect() {
    const doc = this.#observedDocument;
    if (!doc) return;
    this.#observedDocument = void 0;
    this.#contentObserver?.disconnect();
    this.#contentObserver = void 0;
    const events = doc.defaultView?.EventTarget.prototype ?? EventTarget.prototype;
    for (const type of dataEvents) events.removeEventListener.call(this.host, type, this.#dataEvent);
    for (const state of this.#states.values()) {
      state.ready = false;
      state.identity = {};
    }
    this.#snapshots.clear();
    const followers = contextFollowers.get(doc);
    followers?.runtimes.delete(this);
    if (followers && !followers.runtimes.size) {
      followers.observer.disconnect();
      contextFollowers.delete(doc);
    }
  }
};
function withStatePreservingMoves(Base) {
  return class extends Base {
    connectedMoveCallback() {
      this.widgetRuntime.contextChanged();
      super.connectedMoveCallback?.();
    }
  };
}
function withWidgetRuntime(Base) {
  return class WidgetElement extends Base {
    static get observedAttributes() {
      return [.../* @__PURE__ */ new Set([...super.observedAttributes ?? [], ...widgetRuntimeAttributes])];
    }
    widgetRuntime = new WidgetRuntime(this, {
      frameworkAttributes: Base.observedAttributes
    });
    connectedCallback() {
      this.widgetRuntime.connect();
      super.connectedCallback?.();
    }
    disconnectedCallback() {
      this.widgetRuntime.disconnect();
      super.disconnectedCallback?.();
    }
    attributeChangedCallback(name, oldValue, value) {
      if (Base.observedAttributes?.includes(name)) super.attributeChangedCallback?.(name, oldValue, value);
      this.widgetRuntime.attributeChanged(name, oldValue, value);
    }
  };
}
export {
  WidgetRuntime,
  assetURL,
  effectAccepts,
  hasShape,
  isBoolean,
  isDataBlockType,
  isNumber,
  isSeries,
  isString,
  isTable,
  requestMedia,
  widgetInternals,
  widgetLanguage,
  widgetRuntimeAttributes,
  withStatePreservingMoves,
  withWidgetRuntime
};
