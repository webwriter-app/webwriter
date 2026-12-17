import { LitElement, css, html, nothing, svg } from "lit"
import {fixedPopupPosition} from "./popup-position"
import {defaultChoiceBackground} from "./choice-group.styles"
import {captureEditorSelection, restoreEditorSelectionBookmark, type SelectionBookmark} from "../editor-bridge"
import {ribbonIcon} from "../ribbon-icons"
import {getElementPresentation} from "../element-names"
import {graphicShapeDragType, readGraphicShapeDrag} from "../graphic"
import "./insertion-menu"
import {elementDragType, nodeDragType, ribbonInsertionDragType, type InsertionMenu, type InsertionMenuItem} from "./insertion-menu"
import {
  emptyDistributionConfig,
  validateDistributionConfig,
  type DistributionConfig,
  type DistributionItem,
  type DistributionPermission,
} from "../distribution.js"
import type {WidgetPermissionState} from "../widget-options"
import {language, t, SiteLanguageController} from "../site-language"

export interface DistributionSelectionState {
  identity: string
  local: DistributionConfig | null
  effective: DistributionConfig | null
  hiddenByAncestor?: boolean
  canHaveContent?: boolean
  error?: string
  widgetPermissions?: WidgetPermissionState[]
}

export type DistributionInsertDrop = {target: string, general: boolean, action?: string, token?: string}
export type WidgetPermissionChange = {target: string, name: string, value: boolean}

const permissionButtons = ["view", "edit", "move", "delete", "add"] as const
type PermissionButton = typeof permissionButtons[number]

// Keep the document's existing permission keys, including partial grants from older documents.
const permissionKeys: Record<Exclude<PermissionButton, "view">, DistributionPermission[]> = {
  edit: ["edit", "style"], move: ["move"], delete: ["delete"], add: ["duplicate", "insert"],
}

export function updatePermission(config: DistributionConfig, button: keyof typeof permissionKeys, enabled: boolean) {
  const keys = permissionKeys[button]
  return {...config, permissions: enabled
    ? [...new Set([...config.permissions, ...keys])]
    : config.permissions.filter(key => !keys.includes(key))}
}

const permissionLabels = {view: "View", edit: "Edit", move: "Move", delete: "Delete", add: "Add"}
const permissionIcons = {view: "Visible", edit: "Pencil", move: "Position", delete: "Delete", add: "Plus"}
const permissionDescriptions = {
  view: "Let participants see this element in a live session. Hiding it also hides everything inside it.",
  edit: "Let participants edit content and change its appearance.",
  move: "Let participants drag elements to a new position or change their order within this area.",
  delete: "Let participants remove entire elements and their contents. Changing text within an element requires Edit.",
  add: "Let participants duplicate existing elements and insert new ones. Choose what they can insert under Allowed additions.",
}

const defaultConfig = emptyDistributionConfig()
const groupingPresets = [1, 2, 3, 4, 5, 0]

function standardInsertion(id: string) {
  return /^(element|insert-graphic-shape|insert-math|list-style):/.test(id)
}

function groupingName(size: number) {
  if(size < 0) return t("Mixed")
  if(size === 0) return t("Everyone")
  if(size === 1) return t("single")
  if(size === 2) return t("pair")
  return t("Group of {size}", {size})
}

// Translate the complete noun phrase so the article agrees with the element.
// Package labels and other literal names use the generic template.
function permissionTarget(name: string, multiple: boolean) {
  const numbered = /^(slide|column|card) (\d+)$/.exec(name)
  const noun = numbered ? numbered[1] + (multiple ? "" : " {number}") : name
  const source = multiple ? `each selected ${noun}` : `this ${noun}`
  const phrase = t(source, numbered ? {number: numbered[2]} : {})
  return phrase !== source ? phrase : t(multiple ? "each selected {name}" : "this {name}", {name})
}

export class DistributionControls extends LitElement {
  private readonly locale = new SiteLanguageController(this)
  static properties = {
    state: { attribute: false },
    elementName: {attribute: "element-name"},
    items: { attribute: false },
    additionalStates: {attribute: false},
    general: { type: Boolean },
    vertical: { type: Boolean, reflect: true },
    disabled: { type: Boolean },
    pending: { type: Boolean },
    insertDragActive: {type: Boolean},
    customGroupingOpen: {state: true},
    pickerOpen: { state: true },
    query: { state: true },
    dropActive: { state: true },
  }

  static styles = css`
    :host {
      display: block;
      box-sizing: border-box;
      min-width: 0;
      padding: .35rem;
      border: 1px solid #c5ccd5;
      border-radius: 5px;
      color: #202833;
      font: 0.68rem/1.35 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }

    *, *::before, *::after { box-sizing: border-box; }

    #access-summary {
      display: grid;
      align-items: center;
      line-height: 1.2;
      block-size: 2lh;
      margin: 0 0 .35rem;
      color: #52606d;
      white-space: normal;
      overflow-wrap: anywhere;
    }
    #access-summary > span {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      overflow: clip;
      overflow-clip-margin: .2em;
      text-box: trim-both cap alphabetic;
    }
    .bar, .permissions {display: flex; align-items: center; min-width: 0;}
    .bar {gap: .15rem;}
    .permissions {flex: 1; justify-content: flex-end;}
    button, input {font: inherit; color: inherit;}
    button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: .3rem;
      min-height: 1.65rem;
      padding: .2rem .4rem;
      border: 1px solid #c5ccd5;
      border-radius: 4px;
      background: transparent;
      cursor: pointer;
    }
    .bar > .grouping:hover:enabled, .grouping-options button:hover:enabled {background: #edf3f9; border-color: #8eb6df;}
    .grouping-options button[aria-pressed="true"], .bar > .grouping:enabled {background: #e2edf8; color: #375d84;}
    .grouping-options[data-default] button[aria-pressed="true"], .bar > .grouping[data-default]:enabled {
      background: ${defaultChoiceBackground}; color: inherit;
    }
    button:disabled {cursor: default; opacity: .5;}
    button:focus-visible, input:focus-visible {
      outline: 2px solid #3977c7;
      outline-offset: 1px;
    }

    .permissions > button {
      position: relative;
      display: flex;
      flex: 1;
      min-width: 0;
      height: 2rem;
      max-width: 2rem;
      padding: 0;
      border: 0;
      cursor: pointer;
      color: #546372;
      --fill: #f7f7f7;
      --edge: #a9b5c2;
    }
    .permission[aria-pressed="true"] {--fill: #e2edf8; --edge: #8eb6df; color: #375d84;}
    .permission[data-default] {--fill: ${defaultChoiceBackground}; --edge: #a9b5c2; color: inherit;}
    :host([general]) .permission[data-permission="view"] {opacity: 1;}
    .permission:hover:enabled, .permission:has(+ :popover-open), .permission.drop-active {--edge: #3977c7; color: #21558a;}
    .permission.drop-active {background: #cbe4fa;}
    .permission-icon {display: block; width: 100%; height: 100%; pointer-events: none;}
    /* Let the SVG's transparent edges extend past the button without overlapping hit targets. */
    .bar .permission-icon {flex: none; width: calc(100% + .1rem);}
    .hexagon {fill: var(--fill); stroke: var(--edge); stroke-linejoin: round;}
    .strike {stroke: currentColor; stroke-width: 1.25;}
    .strike path:first-child {stroke: var(--fill); stroke-width: 3;}
    .permission[aria-pressed="true"] .strike {display: none;}
    .permission[aria-pressed="mixed"] .strike {transform: rotate(-45deg) scale(.8); stroke-width: 2;}
    :host([vertical]) {
      container-type: inline-size;
      width: 24px;
      padding: 0;
      border: 0;
      color: var(--sl-color-gray-500, #64748b);
      --permission-active: #e5e7eb;
      --permission-hover: #334155;
      pointer-events: auto;
      user-select: none;
    }
    :host([vertical][data-selected]) {
      color: var(--sl-color-primary-400, #38bdf8);
      --permission-active: #dff4ff;
      --permission-hover: #0284c7;
    }
    :host([vertical]) .permissions {flex-direction: column;}
    :host([vertical]) .permissions > button {
      flex: none;
      width: 24px;
      height: 26px;
      min-height: 24px;
      min-width: 24px;
      max-width: none;
      pointer-events: none;
      background: transparent;
      color: inherit;
      --edge: currentColor;
      --fill: white;
    }
    :host([vertical]) .permissions > button:is([aria-pressed="true"], .grouping:not([data-default])) {--fill: var(--permission-active);}
    :host([vertical]) .permission[aria-disabled="true"] {opacity: .55; cursor: default;}
    /* The transparent corners must not block the lock or adjacent hexagons. */
    :host([vertical]) .hexagon {pointer-events: all;}
    /* Each hexagon spans two half-rows. Start on the right so the
       left column begins one half-row lower in keyboard order. */
    @container (min-width: 49px) {
      :host([vertical]) .permissions {
        display: grid;
        grid-template-columns: 21px 28px;
        grid-auto-rows: 12px;
        justify-content: start;
      }
      :host([vertical]) .permissions > button {
        grid-column: 2;
        grid-row: span 2;
        width: 28px;
        height: 24px;
      }
      :host([vertical]) .permissions > button:nth-of-type(even) {grid-column: 1;}
      :host([vertical]) .permission-icon {flex: none; width: 26px; height: 28px; overflow: visible;}
      :host([vertical]) .hexagon {
        transform: rotate(90deg) scale(calc(12 / 11.5), calc(14 / 13));
      }
      :host([vertical]) .permissions > button:focus-visible {outline: none;}
      :host([vertical]) .permissions > button:focus-visible .hexagon {stroke-width: 3; stroke: #3977c7;}
    }
    @media (hover: hover) {
      :host([vertical]) .permissions > button:not([aria-disabled="true"]):hover {color: var(--permission-hover); --fill: var(--permission-active);}
    }
    @media (forced-colors: active) {
      :host([vertical]) .permissions > button {--fill: Canvas; color: ButtonText;}
      :host([vertical]) .permissions > button:is([aria-pressed="true"], .grouping:not([data-default])) {--fill: Highlight; color: HighlightText; --edge: Highlight;}
    }
    .bar > .grouping {flex: none; width: 3.2rem; height: 2rem; gap: .3rem; padding: 0 .2rem; color: #375d84;}
    .bar > .grouping::after {content: ""; flex: none; width: 5px; height: 5px; margin-top: -3px; border: solid currentColor; border-width: 0 1px 1px 0; transform: rotate(45deg);}
    .grouping-glyph {display: inline-flex; align-items: center; gap: 1px; font-size: .65rem; font-weight: 600;}
    .grouping-glyph svg {display: block; width: 13px; height: 16px;}
    .grouping-glyph svg:only-child {width: 19px; height: 19px;}
    .grouping-glyph .size {font: 600 10px/1 system-ui;}
    .grouping-glyph:has(.size) svg {width: 10px;}
    .grouping-glyph:has(.size[data-large]) {flex-direction: column; gap: 0;}
    .grouping-glyph:has(.size[data-large]) svg {height: 12px;}
    :host([vertical]) .grouping > .grouping-glyph {position: absolute; pointer-events: none;}
    :host([vertical]) .grouping > .grouping-glyph svg {width: 8px; height: 10px;}
    :host([vertical]) .grouping > .grouping-glyph svg:only-child {width: 14px; height: 14px;}
    :host([vertical]) .grouping > .grouping-glyph:has(.size) {flex-direction: column; gap: 0;}
    :host([vertical]) .grouping > .grouping-glyph:has(.size[data-large]) svg {height: 8px;}
    :host([vertical]) .grouping > .grouping-glyph .size {font-size: 8px;}
    :host([vertical]) .grouping > .grouping-glyph .size[data-large] {letter-spacing: -.5px;}
    :host([vertical]) .popup {color: #202833; pointer-events: auto;}
    #edit button {width: 100%; justify-content: flex-start; text-align: start; border: 0; overflow-wrap: anywhere;}
    #edit button:hover:enabled {background: #edf3f9;}
    #edit button::before {content: ""; flex: none; width: 1em; height: 1em; border: 1px solid #8796a7; border-radius: 2px; text-align: center; line-height: 1;}
    #edit button[aria-checked=true]::before {content: "✓"; color: white; background: #375d84;}
    #edit button[aria-checked=mixed]::before {content: "−";}
    .apply svg {display: block; width: 1rem; height: 1rem;}
    .popup p {margin: .2rem;}
    .popup {
      position: fixed;
      inset: auto;
      margin: 0;
      z-index: 10000;
      padding: .35rem;
      width: min(14rem, calc(100vw - 1rem));
      max-height: min(22rem, calc(100dvh - 1rem));
      overflow: auto;
      border: 1px solid #c5ccd5;
      border-radius: 5px;
      background: white;
      color: inherit;
      box-shadow: 0 3px 8px #0002;
    }
    @supports (position-area: bottom) {
      .popup {margin-block: 4px; position-area: bottom span-right; position-try-fallbacks: flip-block, flip-inline, flip-block flip-inline;}
    }
    #grouping {width: min(11rem, calc(100vw - 1rem)); -webkit-user-select: none; user-select: none;}
    .grouping-options button {width: 100%; justify-content: flex-start; border-color: transparent; gap: .5rem;}
    .grouping-options .grouping-glyph {justify-content: center; width: 1.9rem; flex: none;}
    .grouping-options form {display: flex; align-items: center; gap: .25rem; padding: .25rem .1rem .1rem .4rem;}
    .grouping-options label {flex: 1;}
    .grouping-options input {width: 3.5rem; -webkit-user-select: text; user-select: text;}
    .grouping-options .apply {width: auto; padding: .25rem;}
    h2 {margin: .2rem; font: 600 .7rem/1.3 system-ui, sans-serif;}
    .error {color: #b91c1c; margin: 0; overflow-wrap: anywhere;}
    input {min-width: 0; padding: .2rem .3rem; border: 1px solid #cbd5e1; border-radius: 4px; background: #fff;}
    @supports not selector(:popover-open) {
      .popup:not([data-open]) {display: none;}
    }
    ul { display: grid; gap: 0.2rem; min-width: 0; margin: 0; padding: 0; list-style: none; }
    li { display: grid; grid-template-columns: 1rem minmax(0, 1fr) auto; align-items: center; gap: 0.35rem; min-width: 0; }
    .allowed-icon, .allowed-icon svg {display: block; width: 1rem; height: 1rem;}
    .allowed-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .insert-icon-button {justify-self: start; display: inline-grid; place-items: center; flex: 0 0 auto; width: 1.65rem; height: 1.65rem; padding: 0; background: transparent;}
    .insert-icon-button svg {display: block; width: 1rem; height: 1rem;}
    .remove {border-color: transparent;}
    .insert-icon-button:hover:enabled {border-color: #8eb6df;}
    .picker { display: grid; gap: 0.3rem; min-width: 0; }
    .picker input[type="search"] { width: 100%; }
    .insert-options {display: grid; gap: 0.45rem; min-width: 0; padding: .2rem; color: #202833;}
  `

  state: DistributionSelectionState | null = null
  elementName = ""
  items: DistributionItem[] = []
  additionalStates: DistributionSelectionState[] = []
  general = false
  vertical = false
  disabled = false
  pending = false
  insertDragActive = false
  private customGroupingOpen = false
  private lastCustomSize?: number

  private get targets() {
    return this.state ? [this.state, ...this.additionalStates] : []
  }

  private configFor(state: DistributionSelectionState) {
    return state.local ?? (this.general ? null : state.effective) ?? defaultConfig
  }

  private get canAdd() {
    return this.general || this.targets.every(state => state.canHaveContent !== false)
  }

  private get insertionEnabled() {
    return this.canAdd && Boolean(this.state) && this.targets.every(state => this.configFor(state).permissions.includes("insert"))
  }

  private get viewEnabled() {
    return this.general || this.targets.every(state => !state.hiddenByAncestor && this.configFor(state).view !== false)
  }

  private get permissionFieldsDisabled() {
    return this.fieldsDisabled || !this.viewEnabled
  }

  private get groupingDisabled() {
    return this.fieldsDisabled || this.vertical && Boolean(this.state?.hiddenByAncestor)
  }

  private get groupingSize() {
    const sizes = this.targets.map(state => {
      const config = this.configFor(state)
      return config.scope === "all" ? 0 : config.scope === "group" ? config.groupSize ?? 3 : 1
    })
    return sizes.every(size => size === sizes[0]) ? sizes[0] ?? 1 : -1
  }

  private setGroupingSize(size: number) {
    if(this.groupingDisabled || !Number.isInteger(size) || size < 0 || size > 999) return
    this.closePopup()
    if(size === this.groupingSize) return
    this.updateConfig(config => {
      const {groupSize: _previous, ...rest} = config
      return {...rest, scope: size === 0 ? "all" : size === 1 ? "individual" : "group", ...(size > 1 ? {groupSize: size} : {})}
    })
  }

  private applyGrouping(event: Event) {
    event.preventDefault()
    const input = this.renderRoot.querySelector<HTMLInputElement>("#size")!
    if(input.reportValidity()) this.setGroupingSize(input.valueAsNumber)
  }

  private renderGroupingGlyph(size: number) {
    const person = html`<svg viewBox="0 0 12 14" fill="currentColor">
      <circle cx="6" cy="3.4" r="3.1"></circle>
      <path d="M0.5 13.5c0-3.6 2.5-6 5.5-6s5.5 2.4 5.5 6"></path>
    </svg>`
    return html`<span class="grouping-glyph" aria-hidden="true">
      ${size === 0 ? ribbonIcon("users-group") : size === -1 ? ribbonIcon("More") : person}
      ${size === 2 ? person : size > 2 ? html`<span class="size" ?data-large=${size > 99}>×${size}</span>` : nothing}
    </span>`
  }

  private renderGrouping() {
    const size = this.groupingSize
    const isDefault = size === 1 || !this.vertical && this.targets.every(state => !state.local)
    const custom = size > 0 && !groupingPresets.includes(size)
    const label = `${t("Grouping")} · ${groupingName(size)}`
    const description = t("Choose whether participants work on separate copies, in groups, or all together.")
    return html`<button type="button" class="grouping" ?data-default=${isDefault} aria-label=${label} aria-description=${description} title=${`${label}\n${description}`}
        tabindex=${this.vertical && !this.nativeToolbarNavigation ? 0 : nothing}
        ?disabled=${this.groupingDisabled} popovertarget="grouping" @click=${this.toggleFallback}>
        ${this.vertical ? this.hexagon() : nothing}
        ${this.renderGroupingGlyph(size)}
      </button>
      <div id="grouping" class="popup" popover="auto" focusgroup="none" @beforetoggle=${this.onBeforeToggle}>
        <div class="grouping-options" ?data-default=${isDefault} role="group" aria-label=${t("Grouping")}>
          ${groupingPresets.map(value => html`<button type="button" aria-pressed=${size === value} ?disabled=${this.fieldsDisabled}
            @click=${() => this.setGroupingSize(value)}>
            ${this.renderGroupingGlyph(value)}<span class="option-name">${groupingName(value).replace(/^./u, letter => letter.toLocaleUpperCase(language()))}</span>
          </button>`)}
          <button type="button" aria-pressed=${custom} aria-expanded=${this.customGroupingOpen}
            aria-controls=${this.customGroupingOpen ? "custom-grouping" : nothing} ?disabled=${this.fieldsDisabled}
            @click=${() => { this.customGroupingOpen = !this.customGroupingOpen }}>
            ${custom ? this.renderGroupingGlyph(size) : html`<span class="grouping-glyph" aria-hidden="true">${ribbonIcon("Pencil")}</span>`}
            ${t("Custom…")}
          </button>
          ${this.customGroupingOpen ? html`<form id="custom-grouping" aria-label=${t("Group size")} @submit=${this.applyGrouping}>
            <label for="size">${t("Group size")}</label>
            <input id="size" name="groupSize" type="number" inputmode="numeric" min="2" max="999" required data-ribbon-input-persistent
              .value=${String(this.lastCustomSize ?? "")} ?disabled=${this.fieldsDisabled}>
            <!-- The editor iframe blocks form submission. Enter still activates the submit button. -->
            <button type="submit" class="apply" aria-label=${t("Apply")} title=${t("Apply")} ?disabled=${this.fieldsDisabled}
              @click=${this.vertical ? this.applyGrouping : nothing}>
              <span aria-hidden="true">${ribbonIcon("Accept")}</span>
            </button>
          </form>` : nothing}
        </div>
      </div>`
  }

  private openPopup: HTMLElement | null = null
  private popupFocus?: {selection: SelectionBookmark | null, triggerFocused: boolean}

  get popupOpen() {
    return Boolean(this.openPopup)
  }

  get groupingOpen() {
    return this.openPopup?.id === "grouping"
  }

  closePopup(hide = true) {
    this.customGroupingOpen = false
    const popup = this.openPopup
    if(!popup) return
    const focus = popup.isConnected && popup.contains(this.shadowRoot!.activeElement) ? this.popupFocus : undefined
    this.openPopup = null
    this.popupFocus = undefined
    if(hide && popup.isConnected) popup.hidePopover?.()
    popup.removeAttribute("data-open")
    if(focus) {
      restoreEditorSelectionBookmark(this.ownerDocument, focus.selection)
      if(focus.triggerFocused) (popup.previousElementSibling as HTMLElement).focus({preventScroll: true})
    }
    this.ownerDocument.removeEventListener("pointerdown", this.dismissOutside, true)
    this.ownerDocument.removeEventListener("keydown", this.dismissEscape)
    this.closePicker()
  }

  private dismissOutside = (event: Event) => {
    const popup = this.openPopup
    const path = event.composedPath()
    if(popup && !path.includes(popup) && !path.includes(popup.previousElementSibling!)) this.closePopup()
  }

  private onFocusOut(event: FocusEvent) {
    const popup = this.openPopup
    const next = event.relatedTarget
    if(popup && next instanceof Node && next !== popup.previousElementSibling && !popup.contains(next)) this.closePopup()
  }

  private dismissEscape = (event: KeyboardEvent) => {
    if(event.key === "Escape") this.closePopup()
  }

  private toggleFallback(event: Event) {
    const button = event.currentTarget as HTMLButtonElement
    if("popoverTargetElement" in HTMLButtonElement.prototype) return
    const popup = button.nextElementSibling as HTMLElement
    const closing = this.openPopup === popup
    if(closing && button.getAttribute("popovertargetaction") === "show") return
    this.closePopup()
    if(closing) return
    popup.setAttribute("data-open", "")
    this.ownerDocument.addEventListener("pointerdown", this.dismissOutside, true)
    this.ownerDocument.addEventListener("keydown", this.dismissEscape)
    this.positionPopup(popup)
  }

  private onBeforeToggle(event: ToggleEvent) {
    const popup = event.currentTarget as HTMLElement
    if(event.newState === "open") this.positionPopup(popup)
    else if(this.openPopup === popup) this.closePopup(false)
  }

  private positionPopup(popup: HTMLElement) {
    if(this.openPopup && this.openPopup !== popup) this.closePopup()
    this.openPopup = popup
    // Focusing the number input in designMode replaces the document selection.
    if(this.vertical) {
      this.popupFocus = {
        selection: captureEditorSelection(this.ownerDocument),
        triggerFocused: this.shadowRoot!.activeElement === popup.previousElementSibling,
      }
    }
    if(!CSS.supports("position-area: bottom")) requestAnimationFrame(() => this.positionFallback())
  }

  private positionFallback() {
    const popup = this.openPopup
    if(!popup?.isConnected) return
    const trigger = popup.previousElementSibling!
    const {left, top} = fixedPopupPosition(trigger.getBoundingClientRect(), popup.getBoundingClientRect(), {width: innerWidth, height: innerHeight})
    Object.assign(popup.style, {left: `${left}px`, top: `${top}px`})
  }

  disconnectedCallback() {
    this.closePopup()
    super.disconnectedCallback()
  }

  pickerOpen = false
  query = ""
  private dropActive = false

  private get dropDisabled() {
    return this.disabled || !this.state || !this.viewEnabled || !this.canAdd
  }

  private acceptsInsertionDrop(event: DragEvent) {
    return !this.dropDisabled && Array.from(event.dataTransfer?.types ?? [])
      .some(type => [ribbonInsertionDragType, elementDragType, nodeDragType, graphicShapeDragType].includes(type))
  }

  private onInsertDragOver(event: DragEvent) {
    if(!this.acceptsInsertionDrop(event)) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer!.dropEffect = "copy"
    this.dropActive = true
  }

  private onInsertDragLeave(event: DragEvent) {
    if(event.relatedTarget instanceof Node && (event.currentTarget as Node).contains(event.relatedTarget)) return
    this.dropActive = false
  }

  private onInsertDrop(event: DragEvent) {
    this.dropActive = false
    if(!this.acceptsInsertionDrop(event) || !this.state) return
    event.preventDefault()
    event.stopPropagation()
    const data = event.dataTransfer!
    const shape = readGraphicShapeDrag(data)
    const action = data.getData(ribbonInsertionDragType) || (data.getData(elementDragType) ? `element:${data.getData(elementDragType)}`
      : shape ? `insert-graphic-shape:${shape.shape}` : "")
    const token = data.getData(nodeDragType)
    if(!action && !token) return
    this.requestInsertion(token ? {token} : {action})
  }

  private requestInsertion(item: {token: string} | {action: string}) {
    for(const state of this.targets) {
      this.dispatchEvent(new CustomEvent<DistributionInsertDrop>("distribution-insert-drop", {
        bubbles: true, composed: true,
        detail: {target: state.identity, general: this.general, ...item},
      }))
    }
  }

  private get fieldsDisabled() {
    return this.disabled || this.pending || !this.state
  }

  private updateConfig(update: (config: DistributionConfig) => DistributionConfig) {
    if(this.fieldsDisabled) return
    for(const state of this.targets) {
      const current = this.configFor(state)
      const next = update(current)
      if(next === current) continue
      const config = validateDistributionConfig(next)
      this.dispatchEvent(new CustomEvent("distribution-config-change", {
        bubbles: true, composed: true,
        detail: {target: state.identity, config, ...(this.general ? {general: true} : {})},
      }))
    }
  }

  private setPermission(permission: PermissionButton, enabled: boolean) {
    if(permission === "view") {
      if(this.general || this.targets.some(state => state.hiddenByAncestor)) return
      this.updateConfig(config => ({...config, view: enabled}))
      return
    }
    if(this.permissionFieldsDisabled || permission === "add" && !this.canAdd) return
    this.updateConfig(config => updatePermission(config, permission, enabled))
  }

  private renderWidgetPermissions() {
    const options = this.targets.flatMap(state => state.widgetPermissions ?? [])
    const names = new Set(options.map(option => option.name))
    const row = (label: string, values: boolean[], change: (enabled: boolean) => void, description?: string, disabled = false) => {
      const checked = values.every(Boolean) ? "true" : values.some(Boolean) ? "mixed" : "false"
      return html`<button type="button" role="checkbox" aria-checked=${checked}
        ?disabled=${disabled || this.permissionFieldsDisabled} title=${description ?? nothing}
        @click=${() => change(checked !== "true")}>${label}</button>`
    }
    return html`<div id="edit" class="popup" popover="auto" focusgroup="none" role="group"
      aria-label=${t("Edit")} @beforetoggle=${this.onBeforeToggle}>
      ${row(t("Edit"), this.targets.map(state => permissionKeys.edit.some(key => this.configFor(state).permissions.includes(key))),
        enabled => this.setPermission("edit", enabled), t(permissionDescriptions.edit))}
      ${Array.from(names, name => {
        const matching = options.filter(option => option.name === name)
        const editable = matching.filter(option => !option.disabled && !option.readOnly)
        const first = matching[0]
        return row(first.label, (editable.length ? editable : matching).map(option => option.value), value => {
          for(const state of this.targets) {
            const option = state.widgetPermissions?.find(option => option.name === name)
            if(!option || option.disabled || option.readOnly || option.value === value) continue
            this.dispatchEvent(new CustomEvent<WidgetPermissionChange>("widget-permission-change", {
              detail: {target: state.identity, name, value}, bubbles: true, composed: true,
            }))
          }
        }, first.disabledReason || first.description, !editable.length)
      })}
    </div>`
  }

  private addItem(item: DistributionItem) {
    this.updateConfig(config => {
      if(config.add.includes(item.id) || item.id.startsWith("element:") && config.add.includes("element:*")) return config
      return {...config, add: [...config.add, item.id], items: [...config.items, item]}
    })
  }

  private toggleAllElements(checked: boolean) {
    this.updateConfig((config) => {
      if(config.add.includes("element:*") === checked) return config
      const elementItems = this.items.filter((item) => item.id.startsWith("element:"))
      const nonElementAdd = config.add.filter((entry) => !entry.startsWith("element:"))
      const nonElementItems = config.items.filter((item) => !item.id.startsWith("element:"))
      if (!checked) return { ...config, add: nonElementAdd, items: nonElementItems }
      return {
        ...config,
        add: [...nonElementAdd, "element:*"],
        items: [...nonElementItems, ...elementItems.map((item) => ({ ...item }))],
      }
    })
  }

  private get insertionItems(): InsertionMenuItem[] {
    const selected = this.targets.map(state => new Set(this.configFor(state).add))
    const entries: InsertionMenuItem[] = []
    if(selected.some(ids => !ids.has("element:*"))) entries.push({ id: "element:*", name: "All standard elements", section: "Media" })
    for (const item of this.items) {
      if(selected.every(ids => ids.has(item.id) || ids.has("element:*") && item.id.startsWith("element:"))) continue
      const section = standardInsertion(item.id) ? "Media" : "Packages"
      entries.push({ id: item.id, name: item.label, html: item.html, section })
    }
    return entries
  }

  private get selectedAdditions() {
    const configs = this.targets.map(state => this.configFor(state))
    const ids = new Set(configs.flatMap(config => config.add))
    const labels: Record<string, string> = {
      element: "Element",
      "insert-graphic-shape": "Graphic shape",
      "insert-math": "Math structure",
      "list-style": "List style",
      "package-member": "Widget",
      "user-snippet": "Snippet",
      package: "Package",
    }
    const items = configs.flatMap(config => config.items)
    return [...ids].map(id => {
      const item = items.find(entry => entry.id === id) ?? this.items.find(entry => entry.id === id)
      const label = id === "element:*" ? t("All standard elements")
        : !item ? t(labels[id.split(":")[0]] ?? "Allowed item")
        : standardInsertion(id) ? t(item.label) : item.label
      const mixed = configs.some(config => !config.add.includes(id))
      const displayLabel = mixed ? `${label} (${t("Mixed")})` : label
      return {id, label: displayLabel, removeLabel: t("Remove {name}", {name: displayLabel})}
    })
  }

  private additionIcon(id: string) {
    if(id === "element:*") return "Section"
    if(id.startsWith("element:")) return getElementPresentation(id.slice("element:".length)).icon
    if(id.startsWith("list-style:")) return getElementPresentation(id.split(":")[1]).icon
    if(id.startsWith("insert-graphic-shape:")) return "Graphic"
    if(id.startsWith("insert-math:")) return "Formula"
    return "FileHorizontal"
  }

  private openPicker() {
    if(!this.state || !this.insertionEnabled || this.permissionFieldsDisabled) return
    this.dispatchEvent(new CustomEvent("distribution-items-request", {detail: this.state.identity, bubbles: true, composed: true}))
    this.query = ""
    this.pickerOpen = true
  }

  private closePicker() {
    this.pickerOpen = false
    this.query = ""
  }

  private onPickerKeydown(event: KeyboardEvent) {
    const menu = this.renderRoot.querySelector<InsertionMenu>("domeditor-insertion-menu")
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      menu?.moveActive(event.key === "ArrowDown" ? 1 : -1)
    } else if (event.key === "Enter") {
      event.preventDefault()
      menu?.selectActive()
    } else if (event.key === "Escape") {
      event.preventDefault()
      this.closePicker()
    }
  }

  private onInsertionSelect(event: Event) {
    event.stopPropagation()
    if(!this.insertionEnabled || this.permissionFieldsDisabled) return
    const item = (event as CustomEvent<InsertionMenuItem>).detail
    if (item.id === "element:*") {
      this.toggleAllElements(true)
    } else if (item.id) {
      const available = this.items.find((entry) => entry.id === item.id)
      if(available?.html) this.addItem(available)
      else if(available) this.requestInsertion({action: available.id})
    }
    this.closePicker()
  }

  private removeAddition(id: string) {
    if(!this.insertionEnabled || this.permissionFieldsDisabled) return
    if (id === "element:*") {
      this.toggleAllElements(false)
      return
    }
    this.updateConfig(config => !config.add.includes(id) ? config : ({
      ...config,
      add: config.add.filter((entry) => entry !== id),
      items: config.items.filter((entry) => entry.id !== id),
    }))
  }

  protected willUpdate(changed: Map<string, unknown>) {
    if(changed.has("state")) {
      const previous = changed.get("state") as DistributionSelectionState | null | undefined
      if(previous?.identity !== this.state?.identity) {
        this.closePopup()
        this.lastCustomSize = undefined
      }
      const size = this.groupingSize
      if(size > 0 && !groupingPresets.includes(size)) this.lastCustomSize = size
    }
    if(changed.has("state") || this.dropDisabled || changed.has("insertDragActive") && !this.insertDragActive) this.dropActive = false
    if(this.pickerOpen && (!this.insertionEnabled || !this.viewEnabled)) this.closePicker()
    if(this.disabled || !this.viewEnabled && this.openPopup?.id !== "grouping"
      || !this.canAdd && this.openPopup?.id === "add") this.closePopup()
  }

  protected updated(changed: Map<string, unknown>) {
    if(this.openPopup && !CSS.supports("position-area: bottom")) this.positionFallback()
    if(changed.has("customGroupingOpen") && this.customGroupingOpen) {
      const input = this.renderRoot.querySelector<HTMLInputElement>("#size")!
      input.focus()
      input.select()
    }
    if (changed.has("pickerOpen") && this.pickerOpen) {
      this.renderRoot.querySelector<HTMLInputElement>(".picker-search")?.focus()
    }
  }

  private renderInsertionOptions() {
    const selectedAdditions = this.selectedAdditions
    return html`<div class="insert-options">
      <h2>${t("Allowed additions")}</h2>
      <ul aria-label=${t("Allowed additions")}>
        ${selectedAdditions.map(({ id, label, removeLabel }) => html`<li>
          <span class="allowed-icon" aria-hidden="true">${ribbonIcon(this.additionIcon(id))}</span>
          <span class="allowed-name">${label}</span>
          <button class="remove insert-icon-button" type="button" aria-label=${removeLabel} title=${removeLabel} ?disabled=${this.permissionFieldsDisabled} @click=${() => this.removeAddition(id)}>
            <span aria-hidden="true">${ribbonIcon("Reject")}</span>
          </button>
        </li>`)}
      </ul>
      <button class="insert-add insert-icon-button" type="button" aria-label=${t("Add element")} title=${t("Add element")} ?disabled=${this.permissionFieldsDisabled} @click=${this.openPicker}>
        <span aria-hidden="true">${ribbonIcon("Plus")}</span>
      </button>
      ${this.pickerOpen && this.viewEnabled ? html`<div class="picker">
        <input
          class="picker-search"
          type="search"
          placeholder=${t("++ Search elements")}
          aria-label=${t("Search elements to allow")}
          .value=${this.query}
          @input=${(event: Event) => { this.query = (event.currentTarget as HTMLInputElement).value }}
          @keydown=${this.onPickerKeydown}
        />
        <domeditor-insertion-menu
          inline
          .open=${true}
          .query=${this.query}
          .items=${this.insertionItems}
          @insertion-menu-select=${this.onInsertionSelect}
          @insertion-menu-close=${this.closePicker}
        ></domeditor-insertion-menu>
      </div>` : nothing}
    </div>`
  }

  private permissionState(permission: PermissionButton) {
    if(permission === "view" && this.general) return "true"
    const values = this.targets.map(state => {
      const config = this.configFor(state)
      if(permission === "view") return !state.hiddenByAncestor && config.view !== false
      if(permission === "add" && !this.general && state.canHaveContent === false) return false
      return permissionKeys[permission].some(key => config.permissions.includes(key))
        || permission === "edit" && !this.general && state.widgetPermissions?.some(option => option.value && !option.disabled && !option.readOnly)
    })
    return values.some(Boolean) ? values.every(Boolean) ? "true" : "mixed" : "false"
  }

  private get accessSummary() {
    if(!this.state) return t("Access settings unavailable.")
    const name = this.general ? "document" : this.elementName
    const target = permissionTarget(name || "element", this.additionalStates.length > 0)
    if(this.permissionState("view") === "false") return t("Only authors can view {target}.", {target})
    const size = this.groupingSize
    if(size < 0 || this.additionalStates.length && permissionButtons.some(key => this.permissionState(key) === "mixed")) {
      return name ? t("Access varies for {target}.", {target}) : t("Access varies across selected elements.")
    }

    const actions = permissionButtons.filter(key => this.permissionState(key) === "true")
      .map(key => t(key === "add" ? "add to" : key))
    const sentence = size === 0 ? "Everyone can {actions} {target}."
      : size === 1 ? "Each reader can {actions} {target}." : "Each group of {size} can {actions} {target}."
    const list = new Intl.ListFormat(t(sentence) === sentence ? "en-US" : language())
    return t(sentence, {actions: list.format(actions), size, target})
  }

  private syncSummaryTitle(event: MouseEvent) {
    const summary = event.currentTarget as HTMLElement
    // Font trimming can make the text box shorter than its own glyphs. Compare with both reserved lines.
    if(event.type === "mouseenter" && summary.firstElementChild!.scrollHeight > summary.clientHeight) {
      summary.title = summary.textContent!
    }
    else summary.removeAttribute("title")
  }

  private hexagon(icon?: string, custom = false) {
    // Keep the frame, 24 × 24 ribbon glyph and strike on the same origin at fractional button widths.
    const strike = custom ? "M-8 -8 1 1" : "M-8 -8 8 8"
    return html`<svg class="permission-icon" aria-hidden="true" viewBox="-13 -14 26 28">
      <path class="hexagon" d="M0 -13 11.5 -6.5V6.5L0 13 -11.5 6.5V-6.5Z"></path>
      ${icon ? svg`<g transform=${custom ? "translate(-1.5 -1.5) scale(.6) translate(-12 -12)" : "scale(.7) translate(-12 -12)"}>${ribbonIcon(icon)}</g>
        <g class="strike"><path d=${strike}></path><path d=${strike}></path></g>
        ${custom ? svg`<path class="asterisk" d="M5 2v6 M2.4 3.5l5.2 3 M2.4 6.5l5.2-3"
          fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"></path>` : nothing}` : nothing}
    </svg>`
  }

  private renderPermission(permission: PermissionButton) {
    const view = permission === "view"
    const add = permission === "add" && !this.vertical
    const hidden = view && this.targets.some(state => state.hiddenByAncestor)
    const noContent = permission === "add" && !this.canAdd
    const disabled = view ? this.general || this.fieldsDisabled || hidden : this.permissionFieldsDisabled || noContent
    const widget = permission === "edit" && !this.general && this.targets.some(state => state.widgetPermissions?.length)
    const label = t(permissionLabels[permission])
    const description = view && this.general
      ? t("Participants can always view the document. You can hide individual elements in their permission boxes.")
      : noContent ? t("At least one selected element cannot contain other elements.")
      : hidden ? t("Participants can’t see this element because its container is hidden. Show the container first to change this permission.")
      : widget ? t("Choose editing and custom widget permissions.")
      : t(permissionDescriptions[permission])
    const pressed = this.permissionState(permission)
    const isDefault = pressed === "true" && (view || this.targets.every(state => !state.local
      && !(widget && state.widgetPermissions?.some(option => option.value))))
    const drop = add && !this.dropDisabled && (this.dropActive || this.insertDragActive)
    return html`<button type="button" class=${drop ? "permission drop-active" : "permission"}
        data-permission=${permission} ?data-default=${isDefault}
        aria-label=${label} aria-pressed=${pressed} aria-description=${description} title=${`${label}\n${description}`}
        ?disabled=${!this.vertical && disabled}
        aria-disabled=${this.vertical && disabled ? "true" : nothing}
        tabindex=${this.vertical && !this.nativeToolbarNavigation ? (view && this.groupingDisabled ? 0 : -1) : nothing}
        popovertarget=${widget ? "edit" : add ? "add" : nothing} popovertargetaction=${add ? "show" : nothing}
        @click=${(event: MouseEvent) => {
          if(disabled) return event.preventDefault()
          if(widget) return this.toggleFallback(event)
          this.setPermission(permission, pressed !== "true")
          if(add) this.toggleFallback(event)
        }}
        @dragover=${add ? this.onInsertDragOver : nothing}
        @dragleave=${add ? this.onInsertDragLeave : nothing}
        @drop=${add ? this.onInsertDrop : nothing}>
        ${this.hexagon(permissionIcons[permission], widget)}
      </button>
      ${widget ? this.renderWidgetPermissions() : nothing}`
  }

  private get nativeToolbarNavigation() {
    // Chrome exposes focusGroup but leaves the arrow keys to the document in designMode.
    return "focusGroup" in HTMLElement.prototype && this.ownerDocument.designMode !== "on"
  }

  private onToolbarKeydown(event: KeyboardEvent) {
    if(this.nativeToolbarNavigation) return
    // In designMode, Tab does not advance through the shadow popup's fields.
    const edit = this.openPopup?.id === "edit"
    if((this.groupingOpen || edit) && event.key === "Tab" && this.ownerDocument.designMode === "on") {
      const fields = Array.from(this.renderRoot.querySelectorAll<HTMLElement>(edit ? "[popovertarget=edit], #edit button:enabled" : ".grouping, #grouping button, #grouping input"))
      const next = fields[fields.indexOf(event.target as HTMLElement) + (event.shiftKey ? -1 : 1)]
      if(!next) return this.closePopup()
      event.preventDefault()
      next.focus()
      return
    }
    const buttons = Array.from(this.renderRoot.querySelectorAll<HTMLButtonElement>(
      edit ? "[popovertarget=edit], #edit button:enabled"
      : this.groupingOpen ? ".grouping, .grouping-options > button" : ".permissions > button:not(:disabled)"))
    const index = buttons.indexOf(event.target as HTMLButtonElement)
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : event.key === "ArrowDown" ? (index + 1) % buttons.length
      : event.key === "ArrowUp" ? (index + buttons.length - 1) % buttons.length : -1
    if(index < 0 || next < 0) return
    event.preventDefault()
    if(!this.popupOpen) {
      buttons[index].tabIndex = -1
      buttons[next].tabIndex = 0
    }
    buttons[next].focus({preventScroll: !this.popupOpen})
  }

  render() {
    if(this.vertical) return html`<div class="permissions" role="toolbar" aria-label=${t("Permissions")}
      aria-orientation="vertical" focusgroup=${this.nativeToolbarNavigation ? "toolbar wrap block" : nothing}
      @keydown=${this.onToolbarKeydown}
      @focusout=${this.onFocusOut}
      @mousedown=${(event: MouseEvent) => {
        if(!(event.target instanceof HTMLInputElement)) event.preventDefault()
      }}>
      ${this.renderGrouping()}
      ${permissionButtons.map(permission => this.renderPermission(permission))}
    </div>`
    const error = this.targets.find(state => state.error)?.error
    return html`<p id="access-summary" role="status" @mouseenter=${this.syncSummaryTitle}
      @mouseleave=${this.syncSummaryTitle}><span>${this.accessSummary}</span></p>
    <div class="bar" role="group" aria-labelledby="access-summary" @focusout=${this.onFocusOut}>
      ${this.renderGrouping()}
      <div class="permissions" role="group" aria-label=${t("Permissions")}>
        ${permissionButtons.map(permission => this.renderPermission(permission))}
        <div id="add" class="popup" popover="auto" role="group" aria-label=${t("Add")} @beforetoggle=${this.onBeforeToggle}>
          ${this.insertionEnabled ? this.renderInsertionOptions() : html`<p>${t("Turn on Add to choose which elements participants can insert.")}</p>`}
        </div>
      </div>
    </div>
    ${error ? html`<p class="error" role="status">${error}</p>` : nothing}`
  }
}

if (!customElements.get("distribution-controls")) {
  customElements.define("distribution-controls", DistributionControls)
}
