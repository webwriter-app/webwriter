import {clearPresentationState, setPresentationState} from "../presentation-state.js"
import {EditorFeature} from "."
import {getDocumentTemplate, isSoleDocumentContent, isViewportDocument, viewportDocumentStyles} from "../document-template"
import {documentLayoutMode} from "../document-layout"
import {$, authoredLayoutSnapshot} from "../utility"
import {remapPastedAuthoredIds} from "../authored-identities"

type WidgetLayoutChange = {
  type: "setWidgetLayout"
  expectedHost: string | null
  expectedVariant?: string
  /** Only supplied for an unchanged, untitled document. */
  initialSnapshot?: string
  target: {host: string, variant?: string, html: string} | null
}

/** Body-equivalent document templates. The live role=document element is the
 * complete state; this feature mirrors its presence to a temporary BODY class
 * for presentation and provides the command for returning to the default
 * BODY root. */
export class TemplateFeature extends EditorFeature {
  readonly #state = "template-active"
  #markedBody: HTMLElement | null = null
  readonly #observer = new MutationObserver(() => this.refresh())
  passiveListeners = {selectionchange: () => { if(this.#markedBody) this.refresh() }}

  enable() {
    if(this.isEnabled) return
    super.enable()
    this.refresh()
    this.#observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["is", "role"],
      childList: true,
      subtree: true,
      characterData: true,
    })
  }

  disable() {
    if(!this.isEnabled) return
    this.#observer.disconnect()
    this.clearMarker(this.#markedBody)
    this.#markedBody = null
    super.disable()
  }

  actions = {
    setWidgetLayout: (change: WidgetLayoutChange) => this.setWidgetLayout(change),
    setFillViewport: ({enabled}: {type: "setFillViewport", enabled: boolean}) => this.setFillViewport(enabled),
    setDocumentTemplate: ({template}: {
      type: "setDocumentTemplate"
      template: "body"
    }) => this.setTemplate(template),
  } as const

  layoutSnapshot() {
    this.editor.doc.flushDOMChanges()
    return authoredLayoutSnapshot(document, this.editor.features.widget.isWidget,
      tag => this.editor.schema.get(tag)?.derivedAttributes)
  }

  private setWidgetLayout({expectedHost, expectedVariant, initialSnapshot, target}: WidgetLayoutChange) {
    const body = document.body, current = getDocumentTemplate()
    if(this.editor.isEditingLocked || !this.editor.allows("edit", body) || documentLayoutMode() !== "document"
      || (current?.localName ?? null) !== expectedHost || (!current && !target)
      || (current && !this.editor.allows("style", current))) return false
    // A package can finish loading after the user edits the starter content.
    // Recheck synchronously before replacing any of the live document.
    const initial = initialSnapshot !== undefined
    if(initial && this.layoutSnapshot() !== initialSnapshot) return false
    const state = this.editor.features.widget.widgetLayoutState()
    if(current && (state.widgetHost !== expectedHost || state.widgetVariant !== expectedVariant)) return false
    const replaceable = state.canStartWidgetLayout || initial && current !== null
    let next: Element | null = null
    if(target) {
      if((target.host === expectedHost && target.variant === expectedVariant) || !this.editor.allows("insert", body)) return false
      if(state.widgetCandidate === target.host && state.widgetVariant === target.variant) {
        next = Array.from(body.children).find(child => child.localName === target.host) ?? null
      }
      else {
        if(!replaceable || typeof target.html !== "string") return false
        const {fragment} = this.editor.parseHTMLFragment(target.html.trim(), false, false)
        next = fragment.firstElementChild
        if(!next || fragment.childNodes.length !== 1 || next.localName !== target.host
          || !this.editor.features.widget.isWidget(next) || !this.editor.schema.allowsPlacement(body, [next])) return false
        remapPastedAuthoredIds(fragment, document, undefined, this.editor.features.widget.isWidget)
      }
      if(!next || !this.editor.allows("style", next)) return false
    }
    const setup = initial && !this.editor.doc.canUndo && !this.editor.doc.canRedo
    const end = setup ? null : this.editor.doc.beginUndoGroup()
    try {
      if(!next) {
        if(!replaceable) return this.setTemplate("body")
        current!.replaceWith(document.createElement("p"))
        this.refresh()
      }
      else {
        if(current) current.replaceWith(next)
        else if(!next.isConnected) {
          for(const node of this.editor.features.widget.layoutBodyNodes()) node.remove()
          body.prepend(next)
        }
        this.applyFillViewport(next, true)
      }
      if(setup) this.editor.doc.syncInitialLayout()
      if(next && next !== this.editor.features.canvas.cameraRoot) this.editor.features.selection.captureElement(next)
      else {
        $.selectDocumentStart()
        this.editor.features.selection.processSelection()
      }
      this.editor.postSelectionPath()
    }
    finally { end?.() }
    // Return the generated DOM before any subsequent input can be mistaken
    // for a default supplied by the layout.
    return initial ? this.layoutSnapshot() : true
  }

  canFillViewport(target: Element) {
    return (this.editor.features.selection.isCaptureSelection || $.isElementSelection)
      && target === this.editor.features.manipulation.styleTarget
      && documentLayoutMode() === "document" && isSoleDocumentContent(target)
      && !target.matches("p, h1, h2, h3, h4, h5, h6, hgroup, ul, ol, menu, dl, li, dt, dd, details, script, style, link, meta, template")
  }

  setFillViewport(enabled: boolean) {
    const target = this.editor.features.manipulation.styleTarget
    if(typeof enabled !== "boolean" || !target.isConnected || this.editor.isEditingLocked
      || !this.editor.allows("style", target) || !this.canFillViewport(target)) return false
    const end = this.editor.doc.beginUndoGroup()
    try { return this.applyFillViewport(target, enabled) }
    finally { end() }
  }

  private applyFillViewport(target: Element, enabled: boolean) {
    if(enabled) {
      // Captions belong to this item, never to opaque widget internals.
      if(!target.localName.includes("-") && !target.hasAttribute("is")) {
        if(target.localName === "table") (target as HTMLTableElement).caption?.remove()
        if(target.localName === "figure") {
          for(const caption of target.querySelectorAll(":scope > figcaption")) caption.remove()
        }
      }
      target.classList.remove("ww-float-left", "ww-float-right", "ww-float-none", "ww-float-sticky", "ww-full-width")
      if(!target.classList.length) target.removeAttribute("class")
      const style = (target as HTMLElement | SVGElement).style
      for(const name of Array.from(style)) {
        if(/^(?:float|clear|position|inset(?:-.*)?|top|right|bottom|left|z-index|margin(?:-.*)?|caption-side|text-align|--ww-(?:float|full-width|caption).*)$/.test(name)) style.removeProperty(name)
      }
      if(!style.length) target.removeAttribute("style")
      const roles = (target.getAttribute("role") ?? "").split(/\s+/).filter(role => role && role.toLowerCase() !== "document")
      target.setAttribute("role", ["document", ...roles].join(" "))
      if(!Array.from(document.head.querySelectorAll("style")).some(style => style.textContent === viewportDocumentStyles)) {
        const style = document.createElement("style")
        style.textContent = viewportDocumentStyles
        document.head.append(style)
      }
    }
    else if(isViewportDocument(target)) {
      const roles = (target.getAttribute("role") ?? "").split(/\s+/).filter(role => role && role.toLowerCase() !== "document")
      if(roles.length) target.setAttribute("role", roles.join(" "))
      else target.removeAttribute("role")
    }
    this.refresh()
    return true
  }

  /** Returns to the default BODY root without discarding the widget or any of
   * its contents. Other authored role fallbacks remain intact. */
  setTemplate(type: "body") {
    const body = document.body
    const current = getDocumentTemplate(body)
    if(type === "body" && current) {
      const remainingRoles = (current.getAttribute("role") ?? "")
        .split(/\s+/)
        .filter(role => role && role.toLowerCase() !== "document")
      if(remainingRoles.length) current.setAttribute("role", remainingRoles.join(" "))
      else current.removeAttribute("role")
    }
    this.refresh()
    $.selectElement(body)
    this.editor.features.selection.processSelection()
    return Boolean(current)
  }

  private clearMarker(body: HTMLElement | null) {
    if(!body) return
    clearPresentationState(body, this.#state, "template-selection")
  }

  private refresh() {
    const body = document.body
    if(this.#markedBody && this.#markedBody !== body) this.clearMarker(this.#markedBody)
    const active = getDocumentTemplate(body)
    if(active) {
      setPresentationState(body, this.#state)
      const selection = document.getSelection()
      if(selection?.rangeCount && (active.contains(selection.anchorNode) || active.contains(selection.focusNode))) {
        setPresentationState(body, "template-selection")
      }
      else clearPresentationState(body, "template-selection")
    }
    else this.clearMarker(body)
    this.#markedBody = active ? body : null
  }
}
