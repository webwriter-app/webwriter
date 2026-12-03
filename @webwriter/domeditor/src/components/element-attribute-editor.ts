import {normalizeURLInput} from "../url-input.js"
import {LitElement, css, html, nothing} from "lit"
import "./style-combobox"
import {isMediaType, mediaAttributeOptions} from "../media"
import {documentLanguageName, orderedLanguageOptions} from "../language-suggestions"
import {renderRibbonOption, ribbonIcon} from "../ribbon-icons"
import {choiceGroupStyles} from "./choice-group.styles"
import {editorInteractionStyles} from "./editing-controls.styles"
import {
  elementAttributeEditability,
  elementAttributeOptions,
  elementEditingLimitation,
  type ElementAttributeOption,
  type ElementAttributeState,
} from "../element-attributes"
import {t, SiteLanguageController} from "../site-language"

type AttributeChangeDetail = {
  path: number[] | null
  targetId?: string
  localName: string
  namespaceURI: string | null
  name: string
  previousName?: string
  value: string | null
}

const emptyAttributeState: ElementAttributeState = {
  path: null,
  localName: "",
  namespaceURI: null,
  name: "Element",
  attributes: {},
}

const numericSuggestions = (name: string) => {
  if(name === "width" || name === "height") return [
    {value: "50", label: "Tiny"}, {value: "100", label: "Small"}, {value: "200", label: "Medium"},
    {value: "400", label: "Large"}, {value: "800", label: "Huge"},
  ]
  const labels = name === "start" || name === "value" ? ["First", "Second", "Third"] : ["Single", "Double", "Triple"]
  return [1, 2, 3].map((number, index) => ({value: String(number), label: labels[index]}))
}

const numericAttributeValue = (name: string, value: string): string | null | undefined => {
  if(!value) return null
  const numeric = Number(value)
  if(!Number.isFinite(numeric)) return undefined
  if(["colspan", "rowspan", "start", "value"].includes(name) && !Number.isInteger(numeric)) return undefined
  return value
}

/** A schema-free attribute editor for the currently selected authored element. */
export class ElementAttributeEditor extends LitElement {
  private readonly locale = new SiteLanguageController(this)
  static properties = {
    state: {attribute: false},
    disabled: {type: Boolean, reflect: true},
    expanded: {type: Boolean, reflect: true},
    mediaOwned: {type: Boolean, attribute: false},
    showOtherAttributes: {type: Boolean, attribute: false},
    languageButton: {type: Boolean, attribute: "language-button", reflect: true},
    documentLanguage: {type: String, attribute: false},
    languageOpen: {state: true},
  }

  static styles = css`
    ${editorInteractionStyles}
    ${choiceGroupStyles}

    :host {
      display: block;
      min-width: 0;
      color: #2f3742;
      font: 0.64rem/1.25 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }

    :host([expanded]) {font-size: .68rem;}
    :host([expanded]) .field {grid-template-columns: 4.4rem minmax(0, 1fr);}
    :host([expanded]) input, :host([expanded]) select {border-color: #c5ccd5; border-radius: 4px;}

    .choice-group button {display: grid; place-items: center; min-height: 1.7rem; padding: .15rem;}
    .choice-group svg {display: block; width: 1rem; height: 1rem;}

    :host([disabled]) {
      opacity: 0.55;
    }

    .fields,
    .attribute-list {
      display: grid;
      gap: 0.35rem;
    }

    .limitation {
      margin-bottom: 0.55rem;
      padding: 0.45rem 0.5rem;
      border: 1px solid #c9d5e3;
      border-left: 0.2rem solid #6684a5;
      border-radius: 0.2rem;
      background: #f3f7fb;
    }

    .limitation strong,
    .limitation span {
      display: block;
    }

    .limitation strong {
      margin-bottom: 0.18rem;
      color: #344f6d;
    }

    .limitation-guidance {
      margin-top: 0.25rem;
      color: #526b86;
    }

    .field {
      display: grid;
      grid-template-columns: minmax(4.6rem, 0.8fr) minmax(0, 1.2fr);
      align-items: center;
      gap: 0.35rem;
    }

    .field > span,
    .attribute-name {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    input,
    select,
    button {
      box-sizing: border-box;
      min-width: 0;
      min-height: 1.65rem;
      border: 1px solid #bcc7d4;
      border-radius: 0.2rem;
      color: inherit;
      background: #fff;
      font: inherit;
    }

    input,
    select {
      width: 100%;
      padding: 0.18rem 0.3rem;
    }

    input[type="checkbox"] {
      justify-self: start;
      width: 1rem;
      min-height: 1rem;
    }

    .language-row {display: flex; align-items: center; gap: .35rem;}
    .language-row > .field {flex: 1; min-width: 0;}
    .more-attributes {flex: 0 0 .85rem; padding: 0; border: 0; background: transparent; cursor: pointer;}
    .more-attributes:hover:not(:disabled) {background: #edf3f9;}
    .more-attributes:active:not(:disabled) {background: #e2edf8; color: #375d84;}
    .more-attributes svg {display: block; width: 100%; height: 1rem; margin: auto;}
    :host([language-button]) {display: inline-flex; flex: none; font: inherit;}
    .language-control {position: relative;}
    .language-trigger {display: grid; place-items: center; box-sizing: border-box; width: 1.45rem; height: 1.45rem; padding: .2rem; border: 1px solid transparent; border-radius: 3px; background: transparent; color: #526b86; cursor: pointer;}
    .language-trigger svg {display: block; width: 1rem; height: 1rem;}
    .language-trigger:hover {background: #e8eef5;}
    .language-trigger[data-different] {background: #fff0bd; color: #765600;}
    .language-trigger[data-different]:hover {background: #ffe59a;}
    .language-trigger[aria-expanded="true"] {position: relative; border-color: #c5ccd5; border-bottom-color: #fff; border-radius: 4px 4px 0 0; background: #fff; color: #375d84;}
    .language-popup {position: fixed; inset: auto; box-sizing: border-box; margin: 0; padding: 0; border: 0; background: transparent; overflow: visible;}
    .language-popup[hidden] {display: none;}
    .language-popup style-combobox {display: block; width: 100%;}
    button:focus-visible {outline: 2px solid #8eb6df; outline-offset: 2px;}

    dialog {
      box-sizing: border-box;
      width: min(32rem, calc(100vw - 2rem));
      max-height: calc(100dvh - 2rem);
      overflow: auto;
      padding: 1rem;
      border: 1px solid #bcc7d4;
      border-radius: .5rem;
      background: #fff;
      color: inherit;
      font: .8rem/1.4 system-ui, sans-serif;
      box-shadow: 0 1rem 3rem rgb(15 23 42 / 25%);
    }
    dialog::backdrop {background: rgb(15 23 42 / 42%);}
    .dialog-heading {display: flex; align-items: center; justify-content: space-between; gap: .5rem; margin-bottom: .75rem;}
    h2, h3 {margin: 0; font-size: 1em;}
    h3 {margin-top: .75rem;}
    .dialog-heading button {display: grid; flex: 0 0 auto; place-items: center; width: 2rem; height: 2rem; padding: 0; border: 0; border-radius: .35rem; color: inherit; background: transparent; cursor: pointer;}
    .dialog-heading button svg {display: block; width: 1.1rem; height: 1.1rem;}
    .dialog-heading button:hover {background: #f1f5f9;}

    .attribute-list {
      margin-top: 0.45rem;
    }

    .attribute-row {
      display: grid;
      grid-template-columns: minmax(3.8rem, 0.8fr) minmax(4rem, 1.2fr) 1.65rem;
      gap: 0.2rem;
      align-items: center;
    }

    .attribute-row button {
      padding: 0;
      color: #8b3440;
      cursor: pointer;
    }

    .attribute-row[data-locked] {
      grid-template-columns: minmax(3.8rem, 0.8fr) minmax(4rem, 1.2fr);
    }

    .attribute-row[data-locked] input {
      color: #697586;
      background: #eef1f5;
    }

    .attribute-reason {
      grid-column: 1 / -1;
      color: #697586;
      font-size: 0.56rem;
    }

    .numeric-control {display: flex; min-width: 0; align-items: center; gap: .2rem;}
    .numeric-control style-combobox {flex: 1 1 auto;}
    .field-label {display: flex; align-items: center; justify-content: space-between; gap: .15rem; min-width: 0;}
    .field-label .field-clear {flex: 0 0 .9rem; width: .9rem; height: .9rem; margin-left: auto; padding: 0; border: 0; background: transparent; color: #666; font: inherit; cursor: pointer;}
    .field-clear:focus-visible {outline: 2px solid #b9d7f5;}

    .add-attribute {
      display: grid;
      grid-template-columns: minmax(3.8rem, 0.8fr) minmax(4rem, 1.2fr) auto;
      gap: 0.2rem;
      margin-top: 0.5rem;
    }

    .add-attribute button {
      padding: 0.15rem 0.4rem;
      color: #315f91;
      cursor: pointer;
    }
  `

  state: ElementAttributeState | null = null
  disabled = false
  expanded = false
  mediaOwned = true
  showOtherAttributes = false
  languageButton = false
  documentLanguage = ""
  private languageOpen = false
  private languageListOpened = false

  private readonly dismissLanguage = (event: PointerEvent | KeyboardEvent) => {
    if(!this.languageOpen) return
    if(event instanceof KeyboardEvent) {
      if(event.key !== "Escape") return
    }
    else if(event.composedPath().includes(this)) return
    this.closeLanguage()
  }

  private closeLanguage() {
    this.languageOpen = false
    this.languageListOpened = false
    this.shadowRoot?.querySelector("style-combobox")?.close(true)
    const popup = this.shadowRoot?.querySelector<HTMLElement>(".language-popup")
    if(popup?.matches(":popover-open")) popup.hidePopover()
  }

  connectedCallback() {
    super.connectedCallback()
    this.ownerDocument.addEventListener("pointerdown", this.dismissLanguage)
    this.ownerDocument.addEventListener("keydown", this.dismissLanguage)
  }

  protected updated(changed: Map<string, unknown>) {
    if((changed.has("state") && changed.get("state") !== null || this.disabled) && this.languageOpen) this.closeLanguage()
    if(this.disabled || !this.state || !this.showOtherAttributes) this.closeDialog()
  }

  disconnectedCallback() {
    this.ownerDocument.removeEventListener("pointerdown", this.dismissLanguage)
    this.ownerDocument.removeEventListener("keydown", this.dismissLanguage)
    this.closeLanguage()
    this.closeDialog()
    super.disconnectedCallback()
  }

  private async openLanguage() {
    if(this.languageOpen) { this.closeLanguage(); return }
    this.languageOpen = true
    await this.updateComplete
    const button = this.shadowRoot?.querySelector<HTMLElement>(".language-trigger")
    const popup = this.shadowRoot?.querySelector<HTMLElement>(".language-popup")
    if(button && popup) {
      const bounds = button.getBoundingClientRect()
      const content = this.closest("ribbon-drawer")?.shadowRoot?.querySelector<HTMLElement>(".controls")?.getBoundingClientRect()
      const pane = (this.getRootNode() as ShadowRoot).querySelector<HTMLElement>(".toolbox-pane-content")?.getBoundingClientRect()
      const left = content?.left ?? bounds.left
      const width = content?.width ?? bounds.width
      popup.style.left = `${Math.max(8, left)}px`
      popup.style.width = `${Math.min(width, window.innerWidth - Math.max(8, left) - 8)}px`
      popup.style.top = `${bounds.bottom - 1}px`
      const picker = popup.querySelector<HTMLElement>("style-combobox")
      if(pane && picker) picker.style.setProperty("--language-list-max-height", `${Math.max(120, pane.bottom - bounds.bottom - 28)}px`)
      popup.showPopover?.()
    }
    const picker = this.shadowRoot?.querySelector("style-combobox")
    await picker?.updateComplete
    picker?.shadowRoot?.querySelector<HTMLInputElement>("input")?.focus()
  }

  private closeDialog() {
    const dialog = this.shadowRoot?.querySelector("dialog")
    if(dialog?.open) dialog.close()
  }

  private dispatchAttribute(name: string, value: string | null, previousName?: string) {
    if(this.disabled) return
    const state = this.state
    if(!state) return
    this.dispatchEvent(new CustomEvent<AttributeChangeDetail>("element-attribute-change", {
      detail: {
        path: state.path ? [...state.path] : null,
        ...(state.targetId ? {targetId: state.targetId} : {}),
        localName: state.localName,
        namespaceURI: state.namespaceURI,
        name,
        ...(previousName && previousName !== name ? {previousName} : {}),
        value,
      },
      bubbles: true,
      composed: true,
    }))
  }

  private dispatchPrimary(option: ElementAttributeOption, event: Event) {
    const input = event.currentTarget as HTMLInputElement | HTMLSelectElement
    const value = option.kind === "boolean"
      ? (input as HTMLInputElement).checked ? "" : null
      : (option.kind === "url" ? normalizeURLInput(input.value) : input.value) || null
    this.dispatchAttribute(option.name, value)
  }

  private renderFieldLabel(option: ElementAttributeOption, state: ElementAttributeState) {
    const editable = elementAttributeEditability(option.name, state.localName, state.namespaceURI).editable
    return html`<span class="field-label"><span id=${`attribute-label-${option.name}`}>${t(option.label)}</span>
      <button type="button" class="field-clear" style=${Object.hasOwn(state.attributes, option.name) && editable ? "" : "visibility: hidden"}
        title=${t("Clear {label}", {label: t(option.label)})} aria-label=${t("Clear {label}", {label: t(option.label)})} ?disabled=${this.disabled || !editable}
        @click=${(event: Event) => { event.preventDefault(); this.dispatchAttribute(option.name, null) }}>×</button>
    </span>`
  }

  private renderPrimary(option: ElementAttributeOption, state: ElementAttributeState) {
    const value = state.attributes[option.name] ?? ""
    const editability = elementAttributeEditability(option.name, state.localName, state.namespaceURI)
    if(option.name === "lang") {
      return html`
        <div class="field">
          ${this.renderFieldLabel(option, state)}
          <style-combobox language-picker
            aria-label=${`${state.name}: ${t(option.label)}`}
            .label=${`${state.name}: ${t(option.label)}`}
            .value=${value}
            .placeholder=${t(option.placeholder ?? "")}
            .options=${orderedLanguageOptions()} .formatValue=${documentLanguageName}
            .disabled=${this.disabled || !editability.editable}
            @combobox-change=${(event: CustomEvent<{value: string}>) => this.dispatchAttribute("lang", event.detail.value || null)}
          ></style-combobox>
        </div>
      `
    }
    if(this.expanded && option.kind === "number") {
      return html`
        <div class="field">
          ${this.renderFieldLabel(option, state)}
          <div class="numeric-control">
            <style-combobox
              aria-label=${`${state.name}: ${t(option.label)}`}
              .label=${`${state.name}: ${t(option.label)}`}
              .value=${value}
              .placeholder=${option.placeholder ?? t("Enter a number")}
              .options=${numericSuggestions(option.name)}
              .showValue=${true}
              .disabled=${this.disabled || !editability.editable}
              @combobox-change=${(event: CustomEvent<{value: string}>) => {
                const next = numericAttributeValue(option.name, event.detail.value.trim())
                if(next === undefined) {
                  const combobox = event.currentTarget as HTMLElement & {value: string, close: (reset?: boolean) => void, requestUpdate: () => void}
                  combobox.value = value
                  combobox.close(true)
                  combobox.requestUpdate()
                  const input = combobox.shadowRoot?.querySelector<HTMLInputElement>("input")
                  if(input) input.value = value
                  return
                }
                this.dispatchAttribute(option.name, next)
              }}
            ></style-combobox>
          </div>
        </div>
      `
    }
    if(option.kind === "boolean") {
      return html`
        <label class="field">
          ${this.renderFieldLabel(option, state)}
          <input
            data-ribbon-input-persistent
            type="checkbox"
            aria-label=${`${state.name}: ${t(option.label)}`}
            .checked=${Object.hasOwn(state.attributes, option.name)}
            ?disabled=${this.disabled || !editability.editable}
            @change=${(event: Event) => this.dispatchPrimary(option, event)}
          />
        </label>
      `
    }
    if(this.expanded && option.kind === "select" && option.options?.length && option.options.length <= 8
      && option.options.every(item => item.label.length <= 14)) {
      const columns = Math.min(4, Math.ceil(option.options.length / (option.options.length > 4 ? 2 : 1)))
      return html`<div class="field">
        ${this.renderFieldLabel(option, state)}
        <div class="choice-group" ?data-default=${!Object.hasOwn(state.attributes, option.name)} style=${`--choice-columns: ${columns}`} role="group" aria-labelledby=${`attribute-label-${option.name}`}>
          ${option.options.map((item, index) => html`<button type="button"
            ?data-top-right=${index === columns - 1} ?data-bottom-left=${index === Math.floor((option.options!.length - 1) / columns) * columns}
            aria-label=${t(item.label)} title=${t(item.label)} aria-pressed=${value === item.value}
            ?disabled=${this.disabled || !editability.editable}
            @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
            @click=${() => this.dispatchAttribute(option.name, item.value || null)}>${renderRibbonOption(option.name, item.value, t(item.label))}</button>`)}
        </div>
      </div>`
    }
    if(option.kind === "select") {
      const options = (option.options ?? []).map(item => ({...item, label: t(item.label)}))
      return html`<div class="field">${this.renderFieldLabel(option, state)}
        <style-combobox .label=${`${state.name}: ${t(option.label)}`} .editable=${false}
          .value=${value} .disabled=${this.disabled || !editability.editable}
          .options=${[...(value && !options.some(item => item.value === value) ? [{value, label: value}] : []), ...options]}
          @combobox-change=${(event: CustomEvent<{value: string}>) => this.dispatchAttribute(option.name, event.detail.value || null)}
        ></style-combobox>
      </div>`
    }
    return html`
      <label class="field">
        ${this.renderFieldLabel(option, state)}
        <input
          data-ribbon-input-persistent
          type=${option.kind === "number" ? "number" : "text"}
          inputmode=${option.kind === "url" ? "url" : nothing}
          aria-label=${`${state.name}: ${t(option.label)}`}
          placeholder=${option.placeholder ?? ""}
          .value=${value}
          ?disabled=${this.disabled || !editability.editable}
          @change=${(event: Event) => this.dispatchPrimary(option, event)}
        />
      </label>
    `
  }

  private renameAttribute(previousName: string, value: string, event: Event) {
    const name = (event.currentTarget as HTMLInputElement).value.trim()
    if(!name || name === previousName) return
    this.dispatchAttribute(name, value, previousName)
  }

  private submitAttribute(event: SubmitEvent) {
    event.preventDefault()
    const form = event.currentTarget as HTMLFormElement
    const name = (form.elements.namedItem("name") as HTMLInputElement | null)?.value.trim() ?? ""
    const value = (form.elements.namedItem("value") as HTMLInputElement | null)?.value ?? ""
    if(!name) return
    this.dispatchAttribute(name, value)
    form.reset()
  }

  render() {
    const state = this.state ?? (this.disabled ? emptyAttributeState : null)
    if(!state) return nothing
    if(this.languageButton) {
      const value = state.attributes.lang ?? ""
      const documentLanguage = this.documentLanguage
      const different = Boolean(value && documentLanguage && value.toLowerCase() !== documentLanguage.toLowerCase())
      const documentName = documentLanguageName(documentLanguage)
      const current = value ? documentLanguageName(value) : `Inherit document language${documentName ? `: ${documentName}` : ""}`
      return html`<div class="language-control">
        <button type="button" class="language-trigger" aria-label=${t("Set {name} language", {name: state.name})} title=${t("Language: {language}", {language: current})}
          aria-haspopup="listbox" aria-expanded=${this.languageOpen} ?data-different=${different} ?disabled=${this.disabled}
          @click=${this.openLanguage}>${ribbonIcon("Language")}</button>
        <div class="language-popup" popover="auto" ?hidden=${!this.languageOpen}
          @toggle=${(event: ToggleEvent) => { if(event.newState === "closed") this.closeLanguage() }}>
          <style-combobox language-picker="popup" aria-label=${t("{name}: Language", {name: state.name})} .label=${t("{name}: Language", {name: state.name})}
            .value=${value} .placeholder=${documentName || t("Language")} .options=${orderedLanguageOptions()} .formatValue=${documentLanguageName}
            .disabled=${this.disabled || !elementAttributeEditability("lang", state.localName, state.namespaceURI).editable}
            @combobox-toggle=${(event: CustomEvent<{open: boolean}>) => {
              if(event.detail.open) this.languageListOpened = true
              else if(this.languageOpen && this.languageListOpened) this.closeLanguage()
            }}
            @combobox-change=${(event: CustomEvent<{value: string}>) => {
              this.dispatchAttribute("lang", event.detail.value || null)
              this.closeLanguage()
            }}></style-combobox>
        </div>
      </div>`
    }
    const mediaNames = new Set(this.mediaOwned && isMediaType(state.localName)
      ? [...mediaAttributeOptions[state.localName].map(option => option.name), "controls", "usemap"]
      : [])
    const attributes = Object.entries(state.attributes).filter(([name]) => !mediaNames.has(name)
      && !(state.localName === "details" && name === "open"))
    const mediaOptions = !this.mediaOwned && isMediaType(state.localName) ? mediaAttributeOptions[state.localName] : []
    const options = [...new Map([...elementAttributeOptions(state.localName), ...mediaOptions].map(option => [option.name, option])).values()]
      .filter(option => !mediaNames.has(option.name))
    const limitation = elementEditingLimitation(state.localName, state.namespaceURI)
    const additionalOptions = options.filter(option => ["id", "class", "title", "dir", "hidden"].includes(option.name))
    return html`
      <div class="language-row">
        ${options.filter(option => option.name === "lang").map(option => this.renderPrimary(option, state))}
        ${this.showOtherAttributes ? html`<button type="button" class="more-attributes" aria-label=${t("Other attributes")} title=${t("Other attributes")}
          aria-haspopup="dialog" aria-controls="attributes-dialog" ?disabled=${this.disabled}
          @click=${() => this.shadowRoot!.querySelector<HTMLDialogElement>("dialog")!.showModal()}>
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>
        </button>` : nothing}
      </div>
      ${this.showOtherAttributes ? html`<dialog id="attributes-dialog" aria-labelledby="attributes-heading">
        <div class="dialog-heading">
          <h2 id="attributes-heading">${state.name} ${t("attributes")}</h2>
          <button type="button" aria-label=${t("Close attributes")} title=${t("Close attributes")} ?disabled=${this.disabled}
            @click=${() => this.shadowRoot!.querySelector<HTMLDialogElement>("dialog")!.close()}>${ribbonIcon("Reject")}</button>
        </div>
        ${limitation ? html`
          <aside class="limitation" aria-label=${t("{name} editing limitation", {name: state.name})}>
            <strong>${limitation.title}</strong>
            <span>${limitation.description}</span>
            <span class="limitation-guidance">${limitation.guidance}</span>
          </aside>
        ` : nothing}
        <div class="fields" role="group" aria-label=${t("{name} common attributes", {name: state.name})}>
          ${options.filter(option => option.name !== "lang" && !additionalOptions.includes(option)).map(option => this.renderPrimary(option, state))}
        </div>
        <h3>${t("All attributes (")}${attributes.length})</h3>
        <div class="attribute-list">
          ${additionalOptions.map(option => this.renderPrimary(option, state))}
          ${attributes.map(([name, value]) => {
            const editability = elementAttributeEditability(name, state.localName, state.namespaceURI)
            return html`
              <div class="attribute-row" ?data-locked=${this.disabled || !editability.editable}>
                <input
                  class="attribute-name"
                  data-ribbon-input-persistent
                  aria-label=${t("Rename {name}", {name})}
                  .value=${name}
                  ?disabled=${this.disabled || !editability.editable}
                  @change=${(event: Event) => this.renameAttribute(name, value, event)}
                />
                <input
                  data-ribbon-input-persistent
                  aria-label=${`${state.name}: ${name}`}
                  .value=${value}
                  ?disabled=${this.disabled || !editability.editable}
                  @change=${(event: Event) => this.dispatchAttribute(name, (event.currentTarget as HTMLInputElement).value)}
                />
                ${!this.disabled && editability.editable ? html`
                  <button type="button" aria-label=${t("Remove {label}", {label: name})} @click=${() => this.dispatchAttribute(name, null)}>×</button>
                ` : nothing}
                ${editability.reason ? html`<span class="attribute-reason">${editability.reason}</span>` : nothing}
              </div>
            `
          })}
        </div>
        ${limitation?.attributes === "read-only" ? nothing : html`
          <form class="add-attribute" aria-label=${t("Add attribute")} @submit=${this.submitAttribute}>
            <input data-ribbon-input-persistent name="name" aria-label=${t("Attribute name")} placeholder="data-name"
              ?disabled=${this.disabled} />
            <input data-ribbon-input-persistent name="value" aria-label=${t("Attribute value")} placeholder=${t("Value")}
              ?disabled=${this.disabled} />
            <button type="submit" ?disabled=${this.disabled}>${t("Add")}</button>
          </form>
        `}
      </dialog>` : nothing}
    `
  }
}

customElements.define("element-attribute-editor", ElementAttributeEditor)

declare global {
  interface HTMLElementTagNameMap {
    "element-attribute-editor": ElementAttributeEditor
  }
}
