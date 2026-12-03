import type {CollaborationUser} from "../domdoc"
import type {PresenceUser} from "../editor-bridge"
import {$, caretRect, fixedClientX, isElement, nodeEdgeRect} from "../utility"
import {collaborationUserIdentity} from "../user-identity"
import {EditorFeature} from "."
import {isMarkElement} from "../marks"

type CaretLayout = {
  clientId: number
  color: string
  name: string
  initials: string
  elementSelection?: Element
  gapPlacement?: "before" | "after"
  gapTransform?: string
  rect: DOMRect
}

/** Awareness-backed virtual remote carets. The caret is positioned in the
 * editor appendix using the viewport rectangle returned by the same DOM Range
 * APIs the browser uses for the native caret. */
export class CollaborationFeature extends EditorFeature {
  readonly #carets = new Map<number, HTMLElement>()
  #frame: number | null = null
  /** Presence shows other participants. The local selection and edit stamp
   * change with every keystroke and cannot alter what is rendered or posted. */
  readonly #handleAwarenessChange = (changes?: {added: number[], updated: number[], removed: number[]}) => {
    const local = this.editor.doc.awareness.clientID
    if(changes && [...changes.added, ...changes.updated, ...changes.removed].every(clientId => clientId === local)) return
    this.renderPresence(true)
  }
  readonly #handleProviderStatus = () => this.renderPresence(true)
  /** Document edits and scrolling can occur many times per frame. */
  readonly #scheduleRender = () => {
    if(this.#frame === null) this.#frame = requestAnimationFrame(() => {
      this.#frame = null
      this.renderPresence()
    })
  }

  enable() {
    if(this.isEnabled) return
    super.enable()
    this.editor.doc.awareness.on("change", this.#handleAwarenessChange)
    this.editor.doc.provider?.on("status", this.#handleProviderStatus)
    this.editor.doc.doc.on("afterTransaction", this.#scheduleRender)
    window.addEventListener("resize", this.#scheduleRender)
    document.addEventListener("scroll", this.#scheduleRender, true)
    this.renderPresence(true)
  }

  disable() {
    if(!this.isEnabled) return
    this.editor.doc.awareness.off("change", this.#handleAwarenessChange)
    this.editor.doc.provider?.off("status", this.#handleProviderStatus)
    this.editor.doc.doc.off("afterTransaction", this.#scheduleRender)
    window.removeEventListener("resize", this.#scheduleRender)
    document.removeEventListener("scroll", this.#scheduleRender, true)
    if(this.#frame !== null) cancelAnimationFrame(this.#frame)
    this.#frame = null
    this.editor.postPresence([])
    this.#carets.forEach(caret => caret.remove())
    this.#carets.clear()
    super.disable()
  }

  renderPresence(notify = false) {
    if(!this.isEnabled) return
    const states = Array.from(this.editor.doc.awareness.getStates())
      .filter(([clientId]) => clientId !== this.editor.doc.awareness.clientID)
      .sort(([a], [b]) => a - b)
    const users = states.map(([clientId, state]) => ({
      clientId,
      ...this.#user(clientId, state.user),
    } satisfies PresenceUser))
    const usersByClientId = new Map(users.map(user => [user.clientId, user]))
    if(notify) this.editor.postPresence(users, this.editor.doc.connectionStatus)
    const carets: CaretLayout[] = []

    for(const [clientId, state] of states) {
      if(!state.selection) continue
      const selection = this.editor.doc.domSelectionForClient(clientId)
      if(!selection) continue
      const point = {node: selection.focusNode, offset: selection.focusOffset}
      if(!isElement(point.node) && !(point.node instanceof Text)) continue
      if(point.node !== document.body && !document.body.contains(point.node)) continue
      const user = usersByClientId.get(clientId)!
      const elementSelection = selection.anchorNode === selection.focusNode &&
        isElement(selection.anchorNode) &&
        Math.abs(selection.anchorOffset - selection.focusOffset) === 1
        ? selection.anchorNode.childNodes.item(Math.min(selection.anchorOffset, selection.focusOffset))
        : undefined
      const selectedElement = elementSelection instanceof Element && !isMarkElement(elementSelection)
        ? elementSelection
        : undefined
      const gap = !selectedElement && selection.anchorNode === selection.focusNode &&
        selection.anchorOffset === selection.focusOffset
        ? $.gapAnchorAt(point.node, point.offset) : null
      const gapPosition = gap && this.editor.features.selection.transformedGapCaretPosition(gap.element, gap.placement,
        gap.placement === "after" ? parseFloat(getComputedStyle(gap.element).marginBottom) || 0 : 0)
      const edge = gap && !gapPosition ? nodeEdgeRect(gap.element, gap.placement === "before" ? "first" : "last") : null
      carets.push({
        clientId,
        color: user.color,
        name: user.name,
        initials: user.initials,
        elementSelection: selectedElement,
        gapPlacement: gap?.placement,
        gapTransform: gapPosition?.transform,
        rect: selectedElement
          ? selectedElement.getBoundingClientRect()
          : gapPosition
          ? new DOMRect(gapPosition.x, gapPosition.y, 0, 0)
          : edge
          ? new DOMRect(edge.left, gap!.placement === "before" ? edge.top : edge.bottom, 0, 0)
          : caretRect(point.node, point.offset),
      })
    }

    // Reuse each client's caret element instead of rebuilding the appendix.
    const rendered = new Set(carets.map(caret => caret.clientId))
    this.#carets.forEach((element, clientId) => {
      if(rendered.has(clientId) && element.isConnected) return
      element.remove()
      this.#carets.delete(clientId)
    })
    carets.forEach(caret => {
      const existing = this.#carets.get(caret.clientId)
      const element = existing ?? document.createElement("div")
      const isElementSelection = caret.elementSelection !== undefined
      const isGapCaret = caret.gapPlacement !== undefined
      element.className = ""
      element.removeAttribute("style")
      element.classList.add(
        "◆",
        "◆editor-only",
        "◆presence-caret",
        ...(isElementSelection ? ["◆presence-element-selection"] : []),
        ...(isGapCaret ? ["◆presence-gap-caret"] : []),
      )
      element.setAttribute(
        "part",
        isElementSelection
          ? "presence-element-selection"
          : isGapCaret ? `gap-caret presence-gap-caret${caret.gapTransform ? " gap-caret-transformed" : ""}` : "presence-caret",
      )
      element.setAttribute("aria-hidden", "true")
      element.dataset.clientId = String(caret.clientId)
      element.title = caret.name
      element.style.setProperty("--presence-color", caret.color)
      if(isElementSelection) {
        element.style.setProperty("width", `${caret.rect.width}px`)
        element.style.setProperty("height", `${caret.rect.height}px`)
      }
      else if(isGapCaret) {
        element.style.setProperty("--presence-gap-caret-size", getComputedStyle(document.body).fontSize || "16px")
        element.style.setProperty("position-anchor", "auto")
        if(caret.gapTransform) element.style.setProperty("--gap-caret-transform", caret.gapTransform)
      }
      else {
        element.style.setProperty("--presence-caret-height", `${caret.rect.height}px`)
      }
      // Range rectangles are viewport coordinates, so fixed positioning keeps
      // the virtual caret exactly over the browser's native caret even when
      // the editor body has a margin, is scrolled, or is transformed.
      element.style.left = `${fixedClientX(caret.rect.left)}px`
      element.style.top = `${caret.rect.top}px`

      const label = element.querySelector("span") ?? document.createElement("span")
      label.classList.add("◆", "◆editor-only", "◆presence-caret-label")
      label.setAttribute(
        "part",
        `presence-caret-label${isElementSelection ? " presence-element-selection-label" : isGapCaret ? " presence-gap-caret-label" : ""}`,
      )
      label.textContent = caret.initials
      if(existing) return
      element.append(label)
      this.editor.addAppendix(element)
      this.#carets.set(caret.clientId, element)
    })
  }

  #user(clientId: number, value: unknown) {
    const user = value && typeof value === "object" ? value as CollaborationUser : {}
    return {
      ...collaborationUserIdentity(clientId, value),
      ...(Number.isFinite(user.lastChange) ? {lastChange: user.lastChange} : {}),
      ...(user.connectionStatus === "connected" || user.connectionStatus === "disconnected"
        ? {connectionStatus: user.connectionStatus} : {}),
    }
  }

}
