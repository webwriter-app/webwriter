import {live} from "lit/directives/live.js"
import {linkKindFromAttributes, linkKindOptions, linkKinds, type InputLinkKind, type LinkKind} from "../links"
import {LitElement, html, nothing} from "lit"
import type {MathSelectionState} from "../math"
import {isOnApple} from "../utility"
import {ribbonIcon} from "../ribbon-icons"
import {t} from "../site-language"
import type {RibbonMenuButton} from "./ribbon-menu"
import "./ribbon-button"
import "./ribbon-combobox"
import "./ribbon-drawer"
import {
  backgroundColorOptions,
  fontFamilyOptions,
  fontSizeOptions,
  markOptions,
  markShortcutLabel,
  mergedMarkGroupFor,
  moreDrawerMarkNames,
  primaryDrawerMarkNames,
  textColorOptions,
  type MarkAttributeValues,
  type MarkName,
  type MarkOption,
  type StyleMarkOption,
  type StyleMarkValues,
  type StyleMarkName,
  type WidgetMarkName,
} from "../marks"

const styleMarkPickers: Record<StyleMarkName, {label: string, options: readonly StyleMarkOption[],
  className: string, defaultLabel?: string, style?: string}> = {
  "font-family": {label: "Font family", options: fontFamilyOptions, className: "font-family", defaultLabel: "Font"},
  "font-size": {label: "Font size", options: fontSizeOptions, className: "font-size", defaultLabel: "Size"},
  color: {label: "Text color", options: textColorOptions, className: "mark-text-color", style: "grid-column: 1; grid-row: 2"},
  "background-color": {label: "Text background color", options: backgroundColorOptions,
    className: "mark-background-color", style: "grid-column: 2; grid-row: 2"},
}

const markFormattingCommands = {
  increaseFontSize: {label: "Increase font size", icon: "IncreaseFontSize"},
  decreaseFontSize: {label: "Decrease font size", icon: "DecreaseFontSize"},
  removeMarks: {label: "Remove formatting", icon: "RemoveMarks"},
}

/** The same Formatting drawer is used by the authoring controls and the editable reader. */
export abstract class MarkControls extends LitElement {
  static properties = {
    svgText: {type: Boolean, attribute: false},
    canMark: {type: Boolean, attribute: "can-mark"},
    canRemoveMarks: {type: Boolean, attribute: "can-remove-marks"},
    marks: {attribute: false},
    popupActive: {type: Boolean, attribute: false},
    attachmentActive: {type: Boolean, attribute: false},
    inputLinkKind: {attribute: false},
    allowedMarks: {attribute: false},
    widgetMarks: {attribute: false},
    markStyles: {attribute: false},
    markAttributes: {attribute: false},
    unavailableInsertions: {attribute: false},
    math: {attribute: false},
  }

  canMark = false

  canRemoveMarks = false

  svgText = false

  marks: MarkName[] = []

  popupActive = false
  attachmentActive = false
  inputLinkKind: InputLinkKind | null = null

  /** Marks allowed by a containing widget. Null allows all marks. */
  allowedMarks: MarkName[] | null = null
  widgetMarks: WidgetMarkName[] | null = null

  markStyles: StyleMarkValues = {}

  markAttributes: MarkAttributeValues = {}

  unavailableInsertions: ReadonlySet<string> = new Set()

  math: MathSelectionState | null = null

  protected abstract commandShortcut(action: string): string
  protected get formulaButtons(): RibbonMenuButton[] { return [] }
  protected get builtInFontsOnly() { return false }
  protected get plainLinksOnly() { return !!this.widgetMarks }

  protected markButton(option: MarkOption) {
    const shortcut = this.commandShortcut(`mark:${option.name}`)
      || markShortcutLabel(option, isOnApple())
    const group = mergedMarkGroupFor(option.name)
    const active = group?.primary === option.name
      ? group.members.some(mark => this.marks.includes(mark))
      : this.marks.includes(option.name)
    return html`
      <ribbon-button
        compact
        toggle
        label=${option.label}
        action=${`mark:${option.name}`}
        icon=${option.icon}
        shortcut=${shortcut}
        ?active=${active}
        ?disabled=${this.markDisabled(option.name)}
      ></ribbon-button>
    `
  }

  protected visibleMarkButton(name: MarkName) {
    return this.markButton(this.markOption(name))
  }

  protected markOption(name: MarkName) {
    return markOptions.find(option => option.name === name)!
  }

  private renderMarkDropdownOption(option: {
    label: string
    icon: string
    action: string
    active: boolean
    disabled: boolean
    radio?: LinkKind
    keepDrawerOpen?: boolean
  }) {
    const label = t(option.label)
    const shortcut = this.commandShortcut(option.action)
    const dispatch = (label: string) => this.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label, keepDrawerOpen: option.keepDrawerOpen},
      bubbles: true,
      composed: true,
    }))
    return html`
      <div class="mark-dropdown-option"
        role=${option.radio ? nothing : "option"} aria-selected=${option.radio ? nothing : option.active}
        title=${option.radio && option.active && !option.disabled ? t("Remove {label}", {label}) : nothing}
        @click=${(event: MouseEvent) => {
          if((event.target as Element).closest("input")) return
          (event.currentTarget as HTMLElement).querySelector("input")?.click()
        }}>
        <input type=${option.radio ? "radio" : "checkbox"} name=${option.radio ? "link-kind" : nothing}
          data-ribbon-input-persistent aria-label=${t("Select {name}", {name: label})}
          .checked=${live(option.active)}
          ?disabled=${option.disabled}
          @pointerdown=${(event: PointerEvent) => event.preventDefault()}
          @click=${option.radio && option.active ? () => dispatch(`remove-link:${option.radio}`) : nothing}
          @change=${(event: Event) => {
            if(option.radio) {
              this.requestUpdate()
              if(!option.active) dispatch(`select-link:${option.radio}`)
            }
            else {
              (event.currentTarget as HTMLInputElement).checked = option.active
              dispatch(option.action)
            }
          }}
        />
        <span class="mark-dropdown-option-icon" aria-hidden="true">${ribbonIcon(option.icon)}</span>
        <span class="mark-dropdown-option-name">${label}</span>
        ${shortcut ? html`<span class="mark-dropdown-shortcut">${shortcut}</span>` : nothing}
      </div>
    `
  }

  protected markDisabled(mark: MarkName) {
    return !this.canMark || this.allowedMarks?.includes(mark) === false
  }

  protected styleMarkDisabled(mark: StyleMarkName) {
    return !this.canMark || this.widgetMarks?.includes(mark) === false
  }

  private moreMarkDisabled(mark: MarkName) {
    return this.markDisabled(mark)
      || (mark !== "s" && (this.svgText || !!this.math?.active))
  }

  protected get moreMarksDisabled() {
    return moreDrawerMarkNames.every(mark => this.moreMarkDisabled(mark))
  }

  protected get moreMarksActive() {
    return moreDrawerMarkNames.some(mark => this.marks.includes(mark))
  }

  protected renderMoreMarksDropdown() {
    return html`
      <div class="mark-dropdown-list" role="listbox" aria-label=${t("More formatting")} aria-multiselectable="true">
        ${moreDrawerMarkNames.map(mark => this.renderMarkDropdownOption({
          ...this.markOption(mark),
          action: `mark:${mark}`,
          active: this.marks.includes(mark),
          disabled: this.moreMarkDisabled(mark),
          keepDrawerOpen: true,
        }))}
      </div>
    `
  }

  protected get activeLinkKind(): LinkKind | null {
    if(this.inputLinkKind) return this.inputLinkKind
    const attributes = this.markAttributes.a ?? {}
    if(!this.svgText && (this.attachmentActive || attributes.download !== undefined)) return "attachment"
    if(this.marks.includes("a")) return linkKindFromAttributes(attributes)
    return this.popupActive ? "popup" : null
  }

  protected linkKindDisabled(kind: LinkKind) {
    return !this.canMark || !!this.math?.active || (this.svgText && kind !== "link" && kind !== "cross-reference")
      || (kind !== "popup" && this.allowedMarks?.includes("a") === false && this.activeLinkKind !== "popup")
  }

  protected get linkButtonDisabled() {
    return !this.canMark || !!this.math?.active
  }

  protected renderLinkDropdown() {
    const active = this.activeLinkKind
    return html`
      <div class="mark-dropdown-list" role="radiogroup" aria-label=${t("Link type")}>
        ${linkKinds.map(kind => this.renderMarkDropdownOption({
          ...linkKindOptions[kind],
          active: active === kind,
          disabled: this.linkKindDisabled(kind),
          radio: kind,
        }))}
      </div>
    `
  }

  protected renderFormulaButton() {
    const insertMathStructureButtons = this.formulaButtons
    const insertionDisabled = this.unavailableInsertions.has("element:math")
    return html`
      <ribbon-button
        class="mark-formula"
        style="grid-column: 8; grid-row: 1"
        label="Formula"
        action="Formula"
        icon="Formula"
        shortcut=${this.commandShortcut("Formula")}
        .insertionDisabled=${insertionDisabled}
        .submenu=${insertionDisabled ? insertMathStructureButtons.map(button => typeof button === "string" ? button : {...button, insertionDisabled}) : insertMathStructureButtons}
        ?disabled=${!!this.widgetMarks || !insertMathStructureButtons.length}
      ></ribbon-button>
    `
  }

  private renderMoreMarksButton() {
    return html`
      <ribbon-button
        class="mark-more"
        compact
        toggle
        dropdown-on-click
        label="More formatting"
        icon="MoreVertical"
        .dropdown=${this.renderMoreMarksDropdown()}
        ?active=${this.moreMarksActive}
        ?disabled=${this.moreMarksDisabled}
      ></ribbon-button>
    `
  }

  private renderLinkButton() {
    const dropdown = this.plainLinksOnly ? null : this.renderLinkDropdown()
    return html`
      <ribbon-button
        class="mark-span"
        style="grid-column: 8; grid-row: 2"
        toggle
        label="Link"
        icon="MarkLink"
        action="mark:a"
        shortcut=${this.commandShortcut("mark:a")}
        ?dropdown-on-click=${!!dropdown && !this.linkButtonDisabled && this.linkKindDisabled("link")}
        .dropdown=${dropdown}
        .dropdownIncludesAction=${!!dropdown}
        ?active=${this.activeLinkKind === "link"}
        ?disabled=${dropdown ? this.linkButtonDisabled : this.markDisabled("a")}
      ></ribbon-button>
    `
  }

  protected renderStyleMarkPicker(name: StyleMarkName, collapsed = false) {
    const {label, options, className, defaultLabel, style} = styleMarkPickers[name]
    const font = name === "font-family" || name === "font-size"
    return html`<ribbon-combobox
      class=${collapsed ? nothing : className} style=${collapsed ? nothing : style ?? nothing}
      name=${name} label=${label} default-value-label=${collapsed ? label : defaultLabel ?? nothing}
      shortcut=${collapsed || font ? this.commandShortcut(`font-picker:${name}`) : nothing}
      variant=${font ? collapsed ? "" : nothing : "color"}
      .options=${options} .value=${this.markStyles[name] ?? ""}
      .builtInFontsOnly=${(collapsed || name === "font-family") && (this.builtInFontsOnly || !!this.widgetMarks)}
      .mathFontsOnly=${name === "font-family" && !!this.math?.active}
      ?disabled=${this.styleMarkDisabled(name)}></ribbon-combobox>`
  }

  protected markFormattingButton(action: keyof typeof markFormattingCommands) {
    return {...markFormattingCommands[action], action, shortcut: this.commandShortcut(action),
      disabled: action === "removeMarks" ? !!this.widgetMarks || !this.canMark && !this.canRemoveMarks : this.styleMarkDisabled("font-size")}
  }

  private renderMarkFormattingButton(action: keyof typeof markFormattingCommands, className?: string, style?: string) {
    const {label, icon, shortcut, disabled} = this.markFormattingButton(action)
    return html`<ribbon-button compact class=${className ?? nothing} style=${style ?? nothing}
      label=${label} action=${action} icon=${icon} shortcut=${shortcut} ?disabled=${disabled}></ribbon-button>`
  }

  protected renderMarkDrawer() {
    return html`
      <ribbon-drawer label="Formatting" icon="MarkBold" layout="marks">
        ${this.renderStyleMarkPicker("font-family")}
        ${this.renderStyleMarkPicker("font-size")}
        ${this.renderMarkFormattingButton("increaseFontSize")}
        ${this.renderMarkFormattingButton("decreaseFontSize")}
        ${this.renderStyleMarkPicker("color")}
        ${this.renderStyleMarkPicker("background-color")}
        ${primaryDrawerMarkNames.map(mark => this.visibleMarkButton(mark))}
        ${this.renderMarkFormattingButton("removeMarks", "mark-remove", "grid-column: 6; grid-row: 2")}
        ${this.renderMoreMarksButton()}
        ${this.renderFormulaButton()}
        ${this.renderLinkButton()}
      </ribbon-drawer>
    `
  }
}
