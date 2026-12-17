import {css, html} from "lit"
import {distributionMarks} from "./distribution.js"
import {isLinkKind, linkKinds, type LinkKind} from "./links"
import {insertMathStructureButtons} from "./math"
import {MarkControls} from "./components/mark-controls"
import {editorInteractionStyles} from "./components/editor-interaction.styles"
import {preserveEditorFocusOnPointerDown} from "./components/ribbon-input"
import type {RibbonComboboxChangeDetail} from "./components/ribbon-combobox"
import {isStyleMarkName, markOptions, markShortcutLabel, mergedMarkGroupFor, moreDrawerMarkNames, primaryDrawerMarkNames, type StyleMarkName} from "./marks"
import {t} from "./site-language"
import {$, caretRect, getContainer, isOnApple} from "./utility"
import type {DistributionReaderContext} from "./distribution-reader"

/** Only the floating container and its collapsed trigger are specific to reading. */
class ReaderMarks extends MarkControls {
  static styles = [editorInteractionStyles, css`
    :host {
      position: fixed;
      z-index: 2147483645;
      display: flex;
      box-sizing: border-box;
      width: max-content;
      color: #2f3742;
      background: #f2f2f2;
      border: 1px solid #c5ccd5;
      border-radius: 6px;
      box-shadow: 0 3px 12px #0002;
      font: 14px/1.2 system-ui, sans-serif;
    }
    :host([hidden]) { display: none; }
    ribbon-drawer { height: 5.625rem; }
    button {
      background: transparent;
      border: 0;
      border-radius: inherit;
      color: inherit;
      padding: 0;
      width: 2rem;
      height: 2rem;
      font: inherit;
      cursor: pointer;
    }
    button:hover { background: #e2effd; }
    button:focus-visible { outline: 2px solid #286bb3; outline-offset: 2px; }
  `]

  expanded = false

  protected get builtInFontsOnly() { return true }
  choices: ReadonlySet<string> = new Set()
  protected get formulaButtons() { return this.choices.has("math") ? insertMathStructureButtons : [] }
  protected linkKindDisabled(kind: LinkKind) { return !this.choices.has(kind) || super.linkKindDisabled(kind) }
  protected get linkButtonDisabled() { return linkKinds.every(kind => this.linkKindDisabled(kind)) }
  protected commandShortcut(action: string) {
    const option = markOptions.find(option => action === "mark:" + option.name)
    return option ? markShortcutLabel(option, isOnApple()) : ""
  }
  protected styleMarkDisabled(name: StyleMarkName) { return !this.choices.has(name) || super.styleMarkDisabled(name) }

  render() {
    return this.expanded ? this.renderMarkDrawer()
      : html`<button type="button" aria-label=${t("Formatting")} title=${t("Formatting")} @click=${() => {
        this.expanded = true
        this.requestUpdate()
      }}>Aa</button>`
  }
}
if(!customElements.get("dom-editor-reader-marks")) customElements.define("dom-editor-reader-marks", ReaderMarks)

export function installReaderMarks(context: DistributionReaderContext, focusLink: () => void) {
  const editor = context.editor!
  const {mark, selection, math} = editor.features
  // A range may span independently configured descendants. Re-read all
  // affected policies on invocation, including after a keyboard took focus.
  const readerMarks = () => {
    const current = document.getSelection()
    if(!current?.rangeCount || !editor.allowsSelection("edit")) return new Set<string>()
    const range = current.getRangeAt(0)
    const allowed = new Set(distributionMarks)
    const restrict = (element: Element | null) => {
      const marks = context.policy(element)?.marks
      if(marks) for(const key of allowed) if(!marks.includes(key)) allowed.delete(key)
    }
    const elementOf = (node: Node) => node instanceof Element ? node : node.parentElement
    restrict(elementOf(range.startContainer))
    if(!range.collapsed) {
      restrict(elementOf(range.endContainer))
      for(const element of elementOf(range.commonAncestorContainer)?.querySelectorAll("*") ?? []) {
        if(range.intersectsNode(element)) restrict(element)
      }
    }
    if(!editor.allowsSelection("style")) for(const name of allowed) if(isStyleMarkName(name)) allowed.delete(name)
    return allowed
  }
  mark.readerMarks = readerMarks
  const drawer = new ReaderMarks()
  drawer.contentEditable = "false"
  drawer.setAttribute("role", "group")
  drawer.setAttribute("aria-label", t("Formatting"))
  drawer.hidden = true
  editor.addAppendix(drawer)
  let saved: Range | undefined
  let touch = false
  let dismissed = false
  let selecting = false

  const hide = () => {
    if(drawer.hidden) return
    drawer.hidden = true
    drawer.expanded = false
    saved = undefined
    drawer.requestUpdate()
  }
  const editable = () => !editor.isEditingLocked && !selection.isInDragSelection && !selection.captureSelectedElement
    && !selection.selectedSectionElement && !$.selectedElement && !math.activeMath && editor.allowsSelection("edit")

  // A text range is not an element anchor. Measure it again when either viewport moves.
  const position = () => {
    if(!saved || drawer.hidden || !drawer.isConnected) return
    const viewport = window.visualViewport
    const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0
    const width = viewport?.width ?? window.innerWidth, bottom = top + (viewport?.height ?? window.innerHeight)
    const gap = 6
    const container = getContainer(saved.startContainer)
    if(!container?.isConnected) return hide()
    // At an empty paragraph or between two BRs the native range can have no box.
    const range = saved.collapsed ? caretRect(saved.startContainer, saved.startOffset) : saved.getBoundingClientRect()
    const rect = range.height ? range : container.getBoundingClientRect()
    const pane = editor.appendix.querySelector<HTMLElement>(".◆reader-keyboard:not([hidden])")
    const limit = Math.min(bottom, pane?.getBoundingClientRect().top ?? bottom)
    drawer.style.visibility = rect.bottom < top || rect.top > limit ? "hidden" : ""
    drawer.style.maxWidth = (width - 2 * gap) + "px"
    drawer.style.overflowX = drawer.scrollWidth > width - 2 * gap ? "auto" : ""
    const box = drawer.getBoundingClientRect()
    const center = touch ? left + width / 2 : rect.left + rect.width / 2
    const above = rect.top - gap - box.height
    const below = rect.bottom + gap
    // Keep the trigger clear of the line just typed whenever it fits below.
    const preferBelow = !drawer.expanded && below + box.height <= limit - gap
    const y = touch ? limit - box.height - gap : preferBelow || above < top + gap ? below : above
    drawer.style.left = Math.max(left + gap, Math.min(center - box.width / 2, left + width - box.width - gap)) + "px"
    drawer.style.top = Math.max(top + gap, Math.min(y, limit - box.height - gap)) + "px"
  }
  const refresh = () => {
    if(editor.appendix.activeElement === drawer) return
    const current = document.getSelection()
    if(selecting || dismissed || !current?.rangeCount || !document.body.contains(current.anchorNode)
      || !editable() || editor.appendix.activeElement) return hide()
    mark.readSelectionOnce(() => {
      const state = mark.getState()
      if(!state.canMark || state.spatialSelection || state.svgText) return hide()
      const range = current.getRangeAt(0)
      drawer.expanded = !range.collapsed || !!(drawer.expanded && saved?.collapsed
        && saved.startContainer === range.startContainer && saved.startOffset === range.startOffset)
      saved = range.cloneRange()
      drawer.canMark = state.canMark
      drawer.canRemoveMarks = mark.canRemoveMarks
      const choices = readerMarks()
      if(!choices.size) return hide()
      drawer.choices = choices
      drawer.allowedMarks = [...primaryDrawerMarkNames, ...moreDrawerMarkNames, "a" as const].filter(name =>
        (name === "a" || choices.has(name)) && state.allowedMarks?.includes(name) !== false)
      drawer.popupActive = !!state.popupActive
      drawer.attachmentActive = !!mark.getAttachmentState()
      drawer.inputLinkKind = mark.getLinkState()?.kind ?? null
      drawer.widgetMarks = state.widgetMarks ?? null
      drawer.marks = state.marks
      drawer.markStyles = mark.getStyleState()
      drawer.markAttributes = mark.getAttributeState()
      drawer.hidden = false
      drawer.requestUpdate()
      void drawer.updateComplete.then(position)
    })
  }
  // Native combobox fields can take the selection. Only restore their range
  // while it still belongs to this editor, then recheck the live permissions.
  const run = (command: () => void) => {
    if(!saved || drawer.hidden || !document.body.contains(saved.commonAncestorContainer)) return
    if(editor.appendix.activeElement === drawer) {
      const range = saved
      drawer.blur()
      $.selectRange(range.startContainer, range.startOffset, range.endContainer, range.endOffset)
    }
    if(!editable()) return hide()
    command()
    refresh()
  }
  const editLink = () => {
    if(mark.selectLinkKind("link", mark.getState().marks.includes("a"))) focusLink()
  }
  mark.requestLinkEditing = editLink
  drawer.addEventListener("pointerdown", event => preserveEditorFocusOnPointerDown(drawer, event))
  drawer.addEventListener("ribbon-button-click", event => run(() => {
    const {label} = (event as CustomEvent<{label: string}>).detail
    if(label === "removeMarks") mark.removeMarks()
    else if(label === "increaseFontSize" || label === "decreaseFontSize") {
      if(editor.allowsSelection("style")) mark.adjustFontSize(label === "increaseFontSize" ? 1 : -1)
    }
    else if(label === "mark:a") editLink()
    else if(label.startsWith("select-link:") || label.startsWith("remove-link:")) {
      const kind = label.split(":")[1]
      if(!isLinkKind(kind) || !readerMarks().has(kind)) return
      if(label.startsWith("remove-")) mark.removeLinkKind(kind)
      else if(mark.selectLinkKind(kind) && kind !== "popup") focusLink()
    }
    else if(label === "Formula" || label.startsWith("insert-math:")) {
      math.insert(label === "Formula" ? undefined : label.slice("insert-math:".length))
    }
    else {
      const name = [...primaryDrawerMarkNames, ...moreDrawerMarkNames].find(name => label === "mark:" + name)
      if(!name || !readerMarks().has(name)) return
      if(mergedMarkGroupFor(name)?.primary === name) mark.toggleMarkGroup(name)
      else mark.toggleMark(name)
    }
  }))
  drawer.addEventListener("ribbon-combobox-change", event => run(() => {
    const {name, value} = (event as CustomEvent<RibbonComboboxChangeDetail>).detail
    if(isStyleMarkName(name) && editor.allowsSelection("style")) mark.setStyleMark(name, value)
  }))
  context.listen(document, "pointerdown", event => {
    if(event.composedPath().includes(drawer)) return
    touch = (event as PointerEvent).pointerType === "touch"
    dismissed = false
    selecting = true
    hide()
  })
  const end = () => { if(selecting) { selecting = false; refresh() } }
  context.listen(document, "pointerup", end)
  context.listen(document, "pointercancel", end)
  context.listen(window, "keydown", event => {
    if((event as KeyboardEvent).key === "Escape" && !drawer.hidden && !event.defaultPrevented) {
      dismissed = true
      hide()
    }
    else if(!event.composedPath().includes(drawer)) dismissed = false
  })
  context.listen(document, "input", event => {
    if(!event.composedPath().includes(drawer)) { drawer.expanded = false; refresh() }
  })
  context.listen(window, "webwriter-distribution-selection", refresh)
  context.listen(window, "webwriter-distribution-marks", refresh)
  context.listen(window, "resize", position)
  document.addEventListener("scroll", position, true)
  if(window.visualViewport) {
    context.listen(window.visualViewport, "scroll", position)
    context.listen(window.visualViewport, "resize", position)
  }
  const resize = new ResizeObserver(position)
  resize.observe(drawer)
  refresh()
  return () => {
    mark.requestLinkEditing = undefined
    mark.readerMarks = undefined
    resize.disconnect()
    document.removeEventListener("scroll", position, true)
  }
}
