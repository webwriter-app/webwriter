import {Document, Element, HTMLElement, Node, PropertySymbol, Range, ShadowRoot, Window} from "happy-dom"

const HAPPY_DOM_GLOBALS = [
  "document",
  "customElements",
  "Node",
  "Element",
  "HTMLElement",
  "HTMLTemplateElement",
  "HTMLScriptElement",
  "HTMLLinkElement",
  "HTMLStyleElement",
  "HTMLParagraphElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "HTMLOptionElement",
  "HTMLDialogElement",
  "HTMLDetailsElement",
  "HTMLSlotElement",
  "HTMLTableElement",
  "HTMLIFrameElement",
  "HTMLAnchorElement",
  "SVGElement",
  "CharacterData",
  "Text",
  "Comment",
  "Document",
  "DocumentFragment",
  "DocumentType",
  "Range",
  "Selection",
  "DOMParser",
  "MutationObserver",
  "ResizeObserver",
  "IntersectionObserver",
  "NodeFilter",
  "NodeList",
  "HTMLCollection",
  "DOMRect",
  "CSS",
  "CSSStyleSheet",
  "CSSRule",
  "CustomEvent",
  "Event",
  "EventTarget",
  "DOMException",
  "getComputedStyle",
  "ShadowRoot",
  "matchMedia",
  "location",
  "navigator",
  "requestAnimationFrame",
  "cancelAnimationFrame",
] as const

/** Applies WebWriter's happy-dom compatibility patches idempotently. */
export function patchHappyDom() {
  const activeElementMarker = Symbol.for("webwriter.happy-dom.shadow-active-element-patched")
  if(!(ShadowRoot.prototype as unknown as Record<symbol, boolean>)[activeElementMarker]) {
    Object.defineProperty(ShadowRoot.prototype, "activeElement", {
      configurable: true,
      get() {
        const self = this as unknown as {ownerDocument: Record<symbol, Element | null | undefined>}
        let active = self.ownerDocument[PropertySymbol.activeElement]
        if(!active?.isConnected) return null
        while(active) {
          const root = active.getRootNode() as ShadowRoot | Document
          if(root === this) return active
          active = (root as ShadowRoot).host
        }
        return null
      },
    })
    ;(ShadowRoot.prototype as unknown as Record<symbol, boolean>)[activeElementMarker] = true
  }

  const htmlStyle = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "style")
  if(htmlStyle && !Object.getOwnPropertyDescriptor(Element.prototype, "style")) {
    Object.defineProperty(Element.prototype, "style", {
      configurable: true,
      get() {
        return (this as Element).namespaceURI === "http://www.w3.org/1998/Math/MathML"
          ? htmlStyle.get?.call(this)
          : undefined
      },
      set(value) {
        if((this as Element).namespaceURI === "http://www.w3.org/1998/Math/MathML") {
          htmlStyle.set?.call(this, value)
        }
      },
    })
  }

  const mutationMarker = Symbol.for("webwriter.happy-dom.observe-mutations-patched")
  if(!(Node.prototype as unknown as Record<symbol, boolean>)[mutationMarker]) {
    const observeMutations = (Node.prototype as unknown as Record<symbol, (listener: unknown) => unknown>)[PropertySymbol.observeMutations]
    const retainedCallbacks = new WeakMap<object, unknown>()
    ;(Node.prototype as unknown as Record<symbol, (listener: unknown) => unknown>)[PropertySymbol.observeMutations] = function(listener: unknown) {
      const entry = listener as {callback?: {deref?: () => unknown}} | null
      const callback = entry?.callback?.deref?.()
      if(entry && callback) retainedCallbacks.set(entry, callback)
      return observeMutations.call(this, listener)
    }
    ;(Node.prototype as unknown as Record<symbol, boolean>)[mutationMarker] = true
  }

  const inertMarker = Symbol.for("webwriter.happy-dom.inert-documents-patched")
  if(!(Document.prototype as unknown as Record<symbol, boolean>)[inertMarker]) {
    const createElementNS = Document.prototype.createElementNS
    Document.prototype.createElementNS = function(...args: Parameters<Document["createElementNS"]>) {
      if(this.defaultView) return createElementNS.apply(this, args)
      const doc = this as unknown as Record<symbol, {customElements: Record<symbol, Map<string, unknown>>}>
      const registry = doc[PropertySymbol.window].customElements
      const definitions = registry[PropertySymbol.registry]
      registry[PropertySymbol.registry] = new Map()
      try {
        const element = createElementNS.apply(this, args) as unknown as Record<symbol, unknown> & {
          localName: string
          content: Record<symbol, unknown>
        }
        element[PropertySymbol.ownerDocument] = this
        if(element.localName === "template") element.content[PropertySymbol.ownerDocument] = this
        return element as unknown as Element
      }
      finally {
        registry[PropertySymbol.registry] = definitions
      }
    }

    for(const name of ["createTextNode", "createComment", "createDocumentFragment", "createProcessingInstruction"] as const) {
      const create = Document.prototype[name] as (...args: unknown[]) => Node
      ;(Document.prototype as unknown as Record<string, (...args: unknown[]) => Node>)[name] = function(...args: unknown[]) {
        const node = create.apply(this, args)
        ;(node as unknown as Record<symbol, unknown>)[PropertySymbol.ownerDocument] = this
        return node
      }
    }

    const docProto = Document.prototype as unknown as {
      createElementNS: (...args: unknown[]) => Element
      importNode: (node: Node, deep?: boolean) => Node
      createRange: () => Range
      [key: string]: unknown
    }
    const importNode = docProto.importNode
    docProto.importNode = function(this: Document, node: Node, deep = false) {
      if(this.defaultView) return importNode.call(this, node, deep)
      let clone: Node
      switch(node.nodeType) {
        case Node.ELEMENT_NODE: {
          const el = node as unknown as globalThis.Element & {
            value?: string
            checked?: boolean
            selected?: boolean
            content?: DocumentFragment
          }
          const clonedEl = this.createElementNS(
            el.namespaceURI,
            el.prefix ? `${el.prefix}:${el.localName}` : el.localName,
          ) as unknown as globalThis.Element & {value?: string; checked?: boolean; selected?: boolean; content?: DocumentFragment}
          for(const attr of Array.from(el.attributes)) {
            clonedEl.setAttributeNS(attr.namespaceURI, attr.name, attr.value)
          }
          if(el.localName === "input") {
            clonedEl.value = el.value
            clonedEl.checked = el.checked
          }
          if(el.localName === "textarea") clonedEl.value = el.value
          if(el.localName === "option") clonedEl.selected = el.selected
          if(deep && el.localName === "template" && el.content && clonedEl.content) {
            for(const child of Array.from(el.content.childNodes)) {
              clonedEl.content.appendChild(docProto.importNode.call(this, child as unknown as Node, true) as unknown as globalThis.Node)
            }
          }
          clone = clonedEl as unknown as Node
          break
        }
        case Node.TEXT_NODE:
          clone = this.createTextNode((node as unknown as Text).data) as unknown as Node
          break
        case Node.COMMENT_NODE:
          clone = this.createComment((node as unknown as Comment).data) as unknown as Node
          break
        case Node.DOCUMENT_FRAGMENT_NODE:
          clone = this.createDocumentFragment() as unknown as Node
          break
        case Node.PROCESSING_INSTRUCTION_NODE: {
          const pi = node as unknown as ProcessingInstruction
          clone = this.createProcessingInstruction(pi.target, pi.data) as unknown as Node
          break
        }
        case Node.DOCUMENT_TYPE_NODE: {
          const dt = node as unknown as DocumentType
          clone = this.implementation.createDocumentType(dt.name, dt.publicId, dt.systemId) as unknown as Node
          break
        }
        default:
          return importNode.call(this, node, deep)
      }
      ;(clone as unknown as Record<symbol, unknown>)[PropertySymbol.ownerDocument] = this
      if(deep) {
        for(const child of Array.from(node.childNodes)) {
          clone.appendChild(docProto.importNode.call(this, child as unknown as Node, true))
        }
      }
      return clone
    }

    const createRange = docProto.createRange
    docProto.createRange = function(this: Document) {
      const range = createRange.call(this) as unknown as Record<symbol, unknown>
      range[PropertySymbol.ownerDocument] = this
      range[PropertySymbol.start] = {node: this, offset: 0}
      range[PropertySymbol.end] = {node: this, offset: 0}
      return range as unknown as Range
    }

    const rangeProto = Range.prototype as unknown as {
      cloneContents: () => DocumentFragment
      cloneRange: () => Range
      startContainer: Node
    }
    const cloneContents = rangeProto.cloneContents
    rangeProto.cloneContents = function(this: Range) {
      const range = this as unknown as {startContainer: {ownerDocument?: unknown}} & Record<symbol, unknown>
      range[PropertySymbol.ownerDocument] = range.startContainer.ownerDocument ?? range.startContainer
      return cloneContents.call(this)
    }

    const cloneRange = rangeProto.cloneRange
    rangeProto.cloneRange = function(this: Range) {
      const range = cloneRange.call(this) as unknown as Record<symbol, unknown>
      range[PropertySymbol.ownerDocument] = (this as unknown as Record<symbol, unknown>)[PropertySymbol.ownerDocument]
      return range as unknown as Range
    }

    ;(Document.prototype as unknown as Record<symbol, boolean>)[inertMarker] = true
  }
}

/** Installs an isolated happy-dom Window onto globalThis for a worker session. */
export function installHappyDomWindow(url = "https://webwriter.local/") {
  const win = new Window({
    url,
    settings: {
      disableCSSFileLoading: true,
      disableJavaScriptFileLoading: true,
      navigation: {disableChildFrameNavigation: true},
      handleDisabledFileLoadingAsSuccess: true,
    },
  })
  patchHappyDom()
  const target = globalThis as unknown as Record<string, unknown>
  Object.defineProperty(target, "window", {value: win, configurable: true, writable: true})
  const keys = new Set<string>(HAPPY_DOM_GLOBALS)
  for(const proto of [win, Object.getPrototypeOf(win)]) {
    if(!proto) continue
    for(const name of Object.getOwnPropertyNames(proto)) {
      if(/^(?:HTML|SVG|XML|CSS|DOM|Node|Element|Document|Range|Selection|Shadow|Mutation|Resize|Intersection|CharacterData|Attr|NamedNodeMap|Window)/.test(name)) {
        keys.add(name)
      }
    }
  }
  for(const key of keys) {
    const value = (win as unknown as Record<string, unknown>)[key]
    if(value === undefined) continue
    const desc = Object.getOwnPropertyDescriptor(target, key)
    if(!desc || desc.configurable) {
      Object.defineProperty(target, key, {value, configurable: true, writable: true})
    }
    else if(desc.writable) {
      target[key] = value
    }
  }
  return {
    window: win,
    async close() {
      await win.happyDOM?.close()
    },
  }
}
