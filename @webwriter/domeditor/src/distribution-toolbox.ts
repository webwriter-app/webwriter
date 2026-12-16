import {LitElement, css, html, nothing} from "lit"
import {keyed} from "lit/directives/keyed.js"
import {choiceGroupStyles} from "./components/choice-group.styles"
import {editorInteractionStyles} from "./components/editor-interaction.styles"
import {preserveEditorFocusOnPointerDown, ribbonInputFromEvent} from "./components/ribbon-input"
import {
  renderDetailsOpen, renderHeadingLevel, renderListIndent, renderListType, renderMediaAttributeField,
  renderOrderedList, renderQuoteCitation, renderTableInsertion, renderToolboxStyles, toolboxStyleDefinitions, toolboxStyleProperties,
} from "./components/element-toolbox"
import type {ElementStyleChangeDetail} from "./components/element-style-editor"
import type {ElementStyleMutation} from "./editor-bridge"
import {authoredDetailsOpen} from "./editor-artifacts"
import {elementAttributeTargetId} from "./element-attributes"
import {getElementPresentation} from "./element-names"
import {specializedElementStyle} from "./element-styles"
import {effectiveDistribution, hasDistributionInstructions} from "./distribution-dom"
import {canEditDistributionAttribute} from "./distribution-validation.js"
import type {DistributionReaderContext} from "./distribution-reader"
import {isMediaType, mediaAttributeOptions, mediaSourceTarget, type MediaAttributeOption} from "./media"
import {ribbonIcon} from "./ribbon-icons"
import {language, languageDirection, t} from "./site-language"
import {normalizeURLInput} from "./url-input.js"
import {$, isAppendixInteraction, pathFromNode} from "./utility"

type StyleChange = ElementStyleChangeDetail | {styles: Record<string, ElementStyleMutation>, boxPreset?: boolean}
type Group = {elements: Element[], style: boolean}

/** The reader owns only the surface and its live targets. The fields and
 * editing commands are shared with the authoring Edit pane. */
class ReaderToolbox extends LitElement {
  static styles = [editorInteractionStyles, choiceGroupStyles, css`
    :host {
      position: fixed; top: 12px; inset-inline-end: 12px; z-index: 2147483647;
      display: flex; flex-direction: column; max-height: calc(100dvh - 24px);
      font: 14px/1.3 system-ui, sans-serif; color: #2f3742; background: #f2f2f2;
      border: 1px solid #c5ccd5; border-radius: 6px; box-shadow: 0 3px 12px #0002;
      max-width: calc(100vw - 24px); box-sizing: border-box;
    }
    :host([hidden]), [hidden] {display: none;}
    @media print { :host {display: none;} }
    header, button, label {display: flex; align-items: center; gap: .4rem;}
    header {flex-shrink: 0; padding-inline: .25rem; justify-content: space-between;}
    button, select, input {font: inherit; color: inherit; box-sizing: border-box; min-width: 0;}
    button {justify-content: center; min-height: 2rem; padding: .3rem .5rem; border: 0; border-radius: 4px; background: transparent; cursor: pointer;}
    button:disabled {opacity: .45; cursor: default;}
    button:hover:not(:disabled) {background: #e2effd;}
    svg {display: block; width: 1rem; height: 1rem; flex-shrink: 0;}
    :focus-visible {outline: 2px solid #286bb3; outline-offset: -2px;}
    select, input:not([type=checkbox]) {border: 1px solid #c5ccd5; border-radius: 4px; padding: .3rem; background: white; width: 100%;}
    header select {width: auto; max-width: 65%; font-size: .9em;}
    #panel {
      box-sizing: border-box; width: min(19rem, 100vw - 26px); min-height: 0;
      container: reader-toolbox / inline-size;
      overflow: auto; overscroll-behavior: contain; border-top: 1px solid #c5ccd5;
    }
    ribbon-drawer {display: block; min-width: 0;}
    .fields {display: grid; grid-template-columns: minmax(0, 1fr); gap: .5rem; grid-column: 1 / -1; width: 100%; font-size: .9em;}
    .fields label:has(input:not([type=checkbox]), select), .develop-field {display: grid; gap: .2rem;}
    .table {display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-auto-rows: 3rem; gap: .25rem;}
    .reset {padding: .2rem; min-height: 1.5rem;}
    @media (pointer: coarse) {
      #panel {width: min(22rem, 100vw - 26px);}
      button, select, input:not([type=checkbox]), label, .reset {min-height: 44px;}
      button {min-width: 44px;}
    }
  `]

  context!: DistributionReaderContext
  private get editor() { return this.context.editor! }
  private groups: Group[] = []
  private active?: Element
  private saved?: Range
  private exact?: Element
  private expanded = false
  private editingField = false
  private resumeEditing = false

  // Keep the panel clear of the keyboards and the approved insertion palette.
  // On a phone use the larger space above or below the current selection.
  position = () => {
    if(!this.isConnected || this.hidden || !this.context.editor) return
    const viewport = window.visualViewport
    let top = (viewport?.offsetTop ?? 0) + 12
    let bottom = top + (viewport?.height ?? innerHeight) - 24
    const keyboard = this.editor.appendix.querySelector<HTMLElement>(".◆reader-keyboard:not([hidden])")
    const dock = (keyboard ?? this.context.controls.parentElement)?.getBoundingClientRect()
    if(dock?.height) {
      const box = this.getBoundingClientRect()
      if(box.left < dock.right && box.right > dock.left) bottom = Math.min(bottom, dock.top - 8)
    }
    if(this.expanded && this.active?.isConnected && (viewport?.width ?? innerWidth) < 680) {
      const caret = this.saved?.getBoundingClientRect()
      const rect = caret?.height ? caret : this.active.getBoundingClientRect()
      if(bottom - rect.bottom > Math.max(175, rect.top - top)) top = Math.max(top, rect.bottom + 8)
      else if(rect.top - top > 175) bottom = Math.min(bottom, rect.top - 8)
    }
    this.style.top = top + "px"
    this.style.maxHeight = Math.max(96, bottom - top) + "px"
  }

  protected updated() { this.position() }

  // designMode consumes Tab and selection shortcuts in shadow fields. Let
  // the browser manage their focus until the user returns to the document.
  focusControls() {
    if(document.designMode === "on") {
      this.resumeEditing = true
      document.designMode = "off"
    }
    this.editingField = true
  }

  leaveControls = () => {
    if(!this.isConnected || !this.context.editor || this.editor.appendix.activeElement === this) return
    // Focusing BODY can create a new caret at the start of the document.
    // Decide whether the selection belonged to a field before that happens.
    const fromField = !document.body.contains(document.getSelection()?.anchorNode ?? null)
    if(this.resumeEditing && this.editor.allows("edit", this.active) && !this.editor.isEditingLocked) {
      document.designMode = "on"
      // After a shadow control blurs, Chromium can otherwise commit the
      // first text replacement without dispatching a cancellable beforeinput.
      if(document.activeElement === document.body && !this.editor.appendix.activeElement) document.body.focus({preventScroll: true})
    }
    this.resumeEditing = false
    this.restoreSelection(fromField)
  }

  pointerDown = (event: Event) => {
    if(!event.composedPath().includes(this)) {
      // The reader boundary already resolved designMode for the new press.
      this.resumeEditing = false
      if(!isAppendixInteraction(event) && event.target instanceof Element && !this.editor.allows("edit", event.target)) {
        this.hidden = true
        this.expanded = false
        this.saved = this.exact = this.active = undefined
        this.groups = []
        this.requestUpdate()
      }
      return
    }
    if(ribbonInputFromEvent(event)) this.focusControls()
    preserveEditorFocusOnPointerDown(this, event as PointerEvent)
  }

  private choices(): Group[] {
    const {selection, manipulation} = this.editor.features
    const selected = selection.selectedOrCapturedElement
    if(!selected || !document.body.contains(selected) || this.editor.isEditingLocked || !this.editor.allowsSelection("edit")) return []
    const owner = effectiveDistribution(selected)?.element
    const byTag = new Map<string, Element[]>()
    for(const element of manipulation.selectedEditingElements()) {
      if(!specializedElementStyle(element.localName) && element.localName !== "hr") continue
      if(element.closest('[contenteditable="false"], [is]') || effectiveDistribution(element)?.element !== owner
        || !this.editor.allows("edit", element)) continue
      const previous = byTag.get(element.localName)?.at(-1)
      if(!previous) byTag.set(element.localName, [])
      else if(previous.contains(element) && element.contains(selected)) byTag.get(element.localName)!.pop()
      byTag.get(element.localName)!.push(element)
    }
    const canStyle = this.editor.allowsSelection("style")
    const preferred = manipulation.topLevelStyleTargets
    // Match the authoring Edit pane's initial target (e.g. the list or
    // figure), falling back to the editable child at a policy boundary.
    const groups = [...byTag.values()]
    groups.sort((a, b) => Number(b.includes(preferred[0])) - Number(a.includes(preferred[0])))
    return groups.map(elements => ({
      elements, style: canStyle && elements.every(element => this.editor.allows("style", element)),
    })).filter(group => group.style || this.options(group) !== nothing)
  }

  refresh = () => {
    if(!this.isConnected || !this.context.editor) return
    const selection = document.getSelection()
    // Chrome retargets a shadow input's selection to HTML. Leave the field
    // and its range alone while typing, even when a selectionchange fires.
    this.editingField = this.editor.appendix.activeElement === this
    if(this.editingField && !document.body.contains(selection?.anchorNode ?? null) && this.active?.isConnected
      && this.editor.allows("edit", this.active) && !this.editor.isEditingLocked) return
    this.groups = this.choices()
    this.hidden = !this.groups.length
    if(this.hidden) this.expanded = false
    this.saved = !this.hidden && selection?.rangeCount && document.body.contains(selection.anchorNode)
      ? selection.getRangeAt(0).cloneRange() : undefined
    this.exact = this.saved ? $.exactSelectedElement : undefined
    if(!this.groups.some(group => group.elements[0] === this.active)) this.active = this.groups[0]?.elements[0]
    this.requestUpdate()
  }

  private restoreSelection(fromField = !document.body.contains(document.getSelection()?.anchorNode ?? null)) {
    const range = this.saved
    if(!this.editingField && this.editor.appendix.activeElement !== this) return
    this.editingField = false
    if(this.editor.appendix.activeElement === this) this.blur()
    if(fromField && range && this.active?.isConnected && document.body.contains(range.commonAncestorContainer)) {
      if(this.exact?.isConnected) $.selectExactElement(this.exact)
      else $.selectRange(range.startContainer, range.startOffset, range.endContainer, range.endOffset)
    }
  }

  private run(group: Group, change: () => void, style = false) {
    if(!this.isConnected || this.hidden || !this.expanded || !this.context.editor || this.active !== group.elements[0]) return
    if(!document.body.contains(document.getSelection()?.anchorNode ?? null)) this.restoreSelection()
    const live = this.choices().find(current => current.elements[0] === this.active)
    if(!live || style && !live.style || live.elements.length !== group.elements.length
      || live.elements.some((element, index) => element !== group.elements[index])) return this.refresh()
    if(!this.context.mutate(change, this.active)) this.context.message(t("This change is not permitted. The accepted document was restored."))
    this.refresh()
  }

  private mediaFields(group: Group, options: MediaAttributeOption[]) {
    const [element] = group.elements
    const source = mediaSourceTarget(element, false)
    const fields = options.filter(option => canEditDistributionAttribute(source.localName, option.name))
    if(!fields.length || !this.editor.allows("edit", source)) return nothing
    const attributes = Object.fromEntries(Array.from(source.attributes, attr => [attr.name, attr.value]))
    return html`${fields.map(option => renderMediaAttributeField(option, {
      attributes, label: t(option.label),
      onChange: event => {
        const input = event.currentTarget as HTMLInputElement
        const value = option.kind === "boolean" ? input.checked ? "" : null
          : (option.kind === "url" ? normalizeURLInput(input.value) : input.value) || null
        if(!canEditDistributionAttribute(source.localName, option.name, value)) {
          input.setCustomValidity(t("Enter a valid address."))
          input.setAttribute("aria-invalid", "true")
          input.reportValidity()
          return
        }
        this.run(group, () => {
          if(source !== mediaSourceTarget(element, false) || !this.editor.allows("edit", source)) return
          if(element.localName === "svg") this.editor.features.manipulation.setAuthoredElementAttribute(element, option.name, value)
          else this.editor.features.media.actions.setMediaAttribute({type: "setMediaAttribute", name: option.name, value})
        })
      },
    }))}`
  }

  private options(group: Group) {
    if(group.elements.length !== 1) return nothing
    const [element] = group.elements
    const {localName, namespaceURI} = element
    const {manipulation, list, table} = this.editor.features
    const scope = () => ({localName, namespaceURI, path: pathFromNode(document.body, element) ?? undefined})
    const attribute = (name: string, value: string | null) => {
      if(canEditDistributionAttribute(localName, name, value)) this.run(group, () => manipulation.setAuthoredElementAttribute(element, name, value))
    }
    if(localName === "details") return renderDetailsOpen(authoredDetailsOpen(element), (_, value) => attribute("open", value))
    if(localName === "blockquote") return renderQuoteCitation(element.getAttribute("cite") ?? "", value => attribute("cite", value || null))
    if(localName === "svg") return this.mediaFields(group, [{name: "aria-label", label: "Alternative text"}])
    if(isMediaType(localName)) return this.mediaFields(group, mediaAttributeOptions[localName])
    if(/^h[1-6]$/.test(localName) && !element.closest("li, dt, dd") && !hasDistributionInstructions(element)) {
      return renderHeadingLevel(localName, level => this.run(group, () => manipulation.setBlockType(level, scope())))
    }
    if(localName === "table" && table.selectedTable === element && table.canEditStructure(table.selectedTable)) {
      return html`<div class="table" role="group" aria-label=${t("Table structure")}
        @ribbon-button-click=${(event: CustomEvent<{label: string}>) => this.run(group, () => {
          const label = event.detail.label
          if(table.selectedTable !== element) return
          if(label === "table-row-above" || label === "table-row-below") table.actions.insertTableRow({
            type: "insertTableRow", side: label === "table-row-above" ? "above" : "below",
          })
          if(label === "table-column-left" || label === "table-column-right") table.actions.insertTableColumn({
            type: "insertTableColumn", side: label === "table-column-left" ? "left" : "right",
          })
        })}>${renderTableInsertion(true, true)}</div>`
    }
    if(localName !== "ol" && localName !== "ul") return nothing
    const ordered = localName === "ol" ? list.getState().ordered : undefined
    const change = (name: "start" | "value" | "type" | "reversed", value: string | null) => {
      if(!canEditDistributionAttribute(name === "value" ? "li" : "ol", name, value || null)) return
      this.run(group, () => name === "value" ? list.setOrderedListItemValue(value) : list.setOrderedListAttribute(name, value))
    }
    return html`
      ${renderListIndent(action => this.run(group, () => list.indentItems(action === "outdentListItems")))}
      ${hasDistributionInstructions(element) || !group.style && (element as HTMLElement).style.listStyleType ? nothing
        : renderListType(localName, [element], type => this.run(group, () => list.setListType(type, [scope()])))}
      ${ordered ? renderOrderedList(ordered, change,
        (name, value, placeholder) => html`<input type="number" .value=${value} placeholder=${t(placeholder)}
          @change=${(event: Event) => change(name, (event.currentTarget as HTMLInputElement).value)} />`,
        (label, value, options, disabled, update) => html`<select aria-label=${t(label)} ?disabled=${disabled}
          @change=${(event: Event) => update((event.currentTarget as HTMLSelectElement).value)}>
          ${options.map(option => html`<option value=${option.value} ?selected=${value === option.value}>${t(option.label)}</option>`)}
        </select>`) : nothing}
    `
  }

  private panel(group: Group) {
    const [target] = group.elements
    const {name, icon} = getElementPresentation(target)
    const profile = group.style ? specializedElementStyle(target.localName) : undefined
    const primary = profile?.primary ?? [], advanced = profile?.advanced ?? []
    const properties = [...primary, ...advanced, ...toolboxStyleProperties, "border-style", "border-color"]
    const {manipulation} = this.editor.features
    const wholeFigure = target.localName === "figure"
    const state = group.style ? manipulation.getElementsStyleState(properties, group.elements, wholeFigure) : null
    const options = this.options(group)
    const key = group.elements.map(elementAttributeTargetId).join(" ")
    const change = (event: CustomEvent<StyleChange>) => {
      const detail = event.detail
      const styles = "styles" in detail ? detail.styles : {[detail.property]: detail.mutation}
      if(!Object.keys(styles).every(name => properties.includes(name)
        || /^(?:margin|padding)-(?:top|right|bottom|left)$|^border-(?:top|right|bottom|left)-(?:color|style|width)$|^border-(?:top|bottom)-(?:left|right)-radius$/.test(name))) return
      this.run(group, () => manipulation.setStylesForElements(group.elements, styles,
        {wholeFigure, boxPreset: "boxPreset" in detail && detail.boxPreset}), true)
    }
    const reset = Object.fromEntries(properties.filter(name => state?.inline[name]).map(name => [name, null]))
    return keyed(key, html`<div @element-style-change=${change}>
      ${options !== nothing || primary.length || advanced.length ? html`
        <ribbon-drawer pane layout="element-style" show-pane-icon label=${name} .displayLabel=${t(name)} icon=${icon}
          .elementCount=${group.elements.length} ?expandable=${advanced.length > 0} data-specialized=${target.localName}>
          ${options !== nothing ? html`<div class="fields">${options}</div>` : nothing}
          ${primary.length ? html`<element-style-editor mode="compact" .allowMarkerImages=${false}
            .definitions=${toolboxStyleDefinitions} .propertyNames=${primary} .selectionKey=${key} .state=${state}></element-style-editor>` : nothing}
          ${advanced.length ? html`<element-style-editor slot="more" mode="compact" dense-choices .allowMarkerImages=${false}
            .definitions=${toolboxStyleDefinitions} .propertyNames=${advanced} .selectionKey=${key} .state=${state}></element-style-editor>` : nothing}
        </ribbon-drawer>` : nothing}
      ${state ? html`<ribbon-drawer pane layout="element-style" show-pane-icon label="Style" .displayLabel=${t("Style")} icon="Theme" expandable>
        <button type="button" class="reset" slot="heading-action" title=${t("Reset styles")} aria-label=${t("Reset styles")}
          ?disabled=${!Object.keys(reset).length} @click=${() => this.run(group, () => manipulation.setStylesForElements(group.elements, reset, {wholeFigure}), true)}>
          ${ribbonIcon("Restore")}</button>
        ${renderToolboxStyles(state, key)}
      </ribbon-drawer>` : nothing}
    </div>`)
  }

  toggle() {
    this.expanded = !this.expanded
    if(!this.expanded) this.restoreSelection()
    this.requestUpdate()
  }

  focusFromKeyboard(event: KeyboardEvent) {
    // The shortcut can run before the browser posts selectionchange.
    this.refresh()
    if(this.hidden) return
    event.preventDefault()
    this.expanded = true
    this.requestUpdate()
    void this.updateComplete.then(() => {
      if(!this.isConnected || this.hidden || !this.expanded) return
      this.shadowRoot?.querySelector<HTMLButtonElement>("header button")?.focus({preventScroll: true})
    })
  }

  render() {
    if(!this.isConnected || !this.context.editor) return nothing
    const group = this.groups.find(item => item.elements[0] === this.active)
    if(!group) return nothing
    return html`<header>
      <button type="button" aria-expanded=${this.expanded} aria-controls="panel" aria-keyshortcuts="Alt+F10"
        title=${this.expanded ? t("Close") : t("Edit")} @click=${this.toggle}>
        ${this.expanded ? html`<span aria-hidden="true">×</span>` : ribbonIcon("Pencil")}${t("Edit")}</button>
      ${this.expanded && this.groups.length > 1 ? html`<select aria-label=${t("Elements")} @change=${(event: Event) => {
        this.active = this.groups[(event.currentTarget as HTMLSelectElement).selectedIndex].elements[0]
        this.requestUpdate()
      }}>
        ${this.groups.map(item => html`<option ?selected=${item === group}>${t(getElementPresentation(item.elements[0]).name)}</option>`)}
      </select>` : nothing}
    </header>
    <div id="panel" ?hidden=${!this.expanded}>${this.expanded ? this.panel(group) : nothing}</div>`
  }
}
if(!customElements.get("dom-editor-reader-toolbox")) customElements.define("dom-editor-reader-toolbox", ReaderToolbox)

export function installReaderToolbox(context: DistributionReaderContext) {
  const panel = new ReaderToolbox()
  panel.context = context
  panel.hidden = true
  panel.contentEditable = "false"
  panel.lang = language()
  panel.dir = languageDirection(language())
  panel.setAttribute("role", "region")
  panel.setAttribute("aria-label", t("Edit"))
  context.editor!.addAppendix(panel)
  context.listen(document, "pointerdown", panel.pointerDown)
  context.listen(document, "pointerup", event => { if(!isAppendixInteraction(event)) panel.refresh() })
  panel.shadowRoot!.addEventListener("focusin", () => panel.focusControls())
  panel.shadowRoot!.addEventListener("focusout", event => {
    const next = (event as FocusEvent).relatedTarget
    if(next instanceof Node && panel.shadowRoot!.contains(next)) return
    queueMicrotask(panel.leaveControls)
  })
  context.listen(window, "webwriter-distribution-selection", panel.refresh)
  context.listen(window, "webwriter-distribution-change", panel.refresh)
  context.listen(window, "resize", panel.position)
  context.listen(document, "scroll", panel.position)
  if(window.visualViewport) {
    context.listen(window.visualViewport, "resize", panel.position)
    context.listen(window.visualViewport, "scroll", panel.position)
  }
  const resize = new ResizeObserver(panel.position)
  const keyboard = context.editor!.appendix.querySelector(".◆reader-keyboard")
  if(keyboard) resize.observe(keyboard)
  if(context.controls.parentElement) resize.observe(context.controls.parentElement)
  context.listen(window, "keydown", event => {
    const key = event as KeyboardEvent
    if(key.defaultPrevented) return
    if(key.altKey && key.key === "F10") panel.focusFromKeyboard(key)
    else if(key.key === "Escape" && !panel.hidden && panel.shadowRoot?.querySelector("header button[aria-expanded=true]")) panel.toggle()
  })
  panel.refresh()
  return () => resize.disconnect()
}
