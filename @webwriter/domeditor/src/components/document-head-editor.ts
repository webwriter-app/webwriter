import {captionNumberStyles, defaultCaptionEnumeration, isCaptionEnumeration, type CaptionSeries} from "../caption-enumeration"
import {LitElement, css, html, nothing} from "lit"
import {
  WEBWRITER_GENERATOR,
  emptyDocumentHeadState,
  type DocumentHeadAction,
  type DocumentHeadField,
  type DocumentHeadState,
} from "../document-head"
import {EditorCombobox} from "./editor-combobox"
import {documentLicenseOptions} from "./license-options"
import {editorInteractionStyles} from "./editing-controls.styles"
import {documentLanguageName, orderedLanguageOptions} from "../language-suggestions"
import {t, SiteLanguageController} from "../site-language"

/** Metadata presentation of the shared editor combobox. */
export class DocumentHeadCombobox extends EditorCombobox {
  static styles = [EditorCombobox.styles, css`
    :host([language-picker]) { --metadata-listbox-width: 13rem; }

    :host(:not([language-picker])) .listbox {
      max-height: min(26rem, calc(100% - .8rem));
      position-try-order: most-height;
    }

    :host(:not([language-picker])) .listbox:has(.option:nth-of-type(5)) {
      min-height: min(9rem, 40dvh);
    }

    .listbox {
      width: max(anchor-size(width), var(--metadata-listbox-width, 22rem));
      position-area: bottom span-left;
      justify-self: end;
    }
  `]
}

/** Common metadata fields and detailed document options. */

export class DocumentHeadEditor extends LitElement {
  private readonly locale = new SiteLanguageController(this)
  static properties = {
    mode: {type: String, reflect: true},
    state: {attribute: false},
    expanded: {type: Boolean, reflect: true},
    compact: {type: Boolean, reflect: true},
    captionKind: {state: true},
  }

  static styles = css`
    ${editorInteractionStyles}
    .caption-enumeration { margin-top: 0.35rem; }
    .caption-enumeration h3 { margin: 0 0 0.35rem; font-size: 0.68rem; }
    .caption-tabs { display: flex; border-bottom: 1px solid #c8d2df; }
    .caption-tab { padding: 0.35rem 0.7rem; border: 0; border-bottom: 2px solid transparent; color: #526b86; background: transparent; cursor: pointer; }
    .caption-tab[aria-selected="true"] { border-bottom-color: #3977c7; color: #174f87; font-weight: 650; }
    .caption-tab:focus-visible { outline: 2px solid #3977c7; outline-offset: -2px; }
    .caption-panel { display: grid; gap: 0.4rem; padding: 0.5rem 0; }
    .caption-panel > label:first-child { display: flex; align-items: center; gap: 0.3rem; }
    .caption-panel .common-control { height: 1.7rem; }

    :host {
      box-sizing: border-box;
      display: block;
      width: 100%;
      min-width: 0;
      height: 100%;
      color: #2f3742;
      font: inherit;
    }

    button,
    input,
    select,
    textarea {
      font: inherit;
    }

    .common-grid {
      box-sizing: border-box;
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      grid-template-rows: repeat(2, minmax(0, 1fr));
      gap: 0.2rem 0.3rem;
      width: 100%;
      height: 100%;
      padding: 0.05rem 0.1rem 0.25rem;
    }

    .common-field {
      display: flex;
      flex-direction: column;
      gap: 0.05rem;
      min-width: 0;
    }

    .theme-field {
      grid-column: 3;
      grid-row: 1 / 3;
    }

    .theme-field .field-control {
      flex: 1 1 auto;
      min-height: 0;
    }

    .field-label {
      overflow: hidden;
      color: #526b86;
      font-size: 0.54rem;
      font-weight: 650;
      line-height: 0.65rem;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .common-control,
    .generator-control {
      box-sizing: border-box;
      width: 100%;
      min-width: 0;
      height: 1.4rem;
      padding: 0 0.35rem;
      border: 1px solid #c8d2df;
      border-radius: 0.25rem;
      color: #2f3742;
      background: transparent;
      font-size: 0.62rem;
    }

    .field-control {
      display: flex;
      align-items: stretch;
      gap: 0.12rem;
      min-width: 0;
    }

    .field-control > :first-child {
      flex: 1 1 auto;
      min-width: 0;
    }

    .field-actions {
      display: flex;
      flex: 0 0 auto;
    }

    .field-action {
      display: grid;
      place-items: center;
      width: 1.05rem;
      height: 1.4rem;
      padding: 0;
      border: 0;
      border-radius: 0.2rem;
      color: #526b86;
      background: transparent;
      font-size: 0.68rem;
      line-height: 1;
      cursor: pointer;
    }

    .field-action:hover {
      color: #174f87;
      background: #dcecff;
    }

    .common-control:focus,
    .generator-control:focus-visible {
      border-color: #3977c7;
      outline: 1px solid #3977c7;
    }

    .generator-control {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 0.25rem;
      cursor: default;
    }

    .generator-control[data-missing] {
      color: #526b86;
      border-style: dashed;
      cursor: pointer;
    }

    .generator-control code {
      overflow: hidden;
      font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
      font-size: 0.61rem;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .advanced {
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
      width: 100%;
      height: 100%;
      min-height: 0;
      padding: 0.45rem 0.1rem 0.15rem;
      border-top: 1px solid #d8dee6;
    }

    .advanced-metadata {
      display: grid;
      flex: 0 0 auto;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.35rem;
    }

    .advanced-metadata .generator-entry {
      grid-column: 1 / -1;
    }

    .generator-entry .generator-control {
      justify-content: flex-start;
      cursor: default;
    }

    :host([compact]) {height: auto; font: .68rem/1.2 system-ui, sans-serif;}
    :host([compact]) .common-grid {grid-template-columns: minmax(0, 1fr); grid-template-rows: none; gap: .4rem; height: auto; padding: 0;}
    :host([compact]) .common-field {display: grid; grid-template-columns: 4.4rem minmax(0, 1fr); align-items: center; gap: .35rem;}
    :host([compact]) .field-label {font: inherit; color: inherit; white-space: normal;}
    :host([compact]) .common-control,
    :host([compact]) .generator-control {height: 1.7rem; padding: .2rem; font-size: .68rem; border-color: #c5ccd5;}
    :host([compact]) .common-control:hover {border-color: #8eb6df; background: #eef4fb;}
    :host([compact]) document-head-combobox {height: 1.7rem; --metadata-combobox-height: 1.7rem; --metadata-combobox-font-size: .68rem;}
    :host([compact]) .advanced {height: auto; padding: 0; border: 0;}
    :host([compact]) .advanced-metadata {grid-template-columns: minmax(0, 1fr);}
    .description-field {grid-column: 1 / -1;}
    :host([compact]) .description-field {display: flex; align-items: stretch; gap: .2rem;}
    .description-label {display: flex; align-items: center; justify-content: space-between;}
    .language-label {display: flex; align-items: center; justify-content: space-between;}
    .language-label .field-actions {margin-left: auto;}
    .description-field .common-control,
    :host([compact]) .description-field .common-control {height: auto; min-height: calc(3lh + .4rem + 2px); padding: .2rem; line-height: 1.2; resize: vertical;}
  `

  mode: "common" | "advanced" = "common"
  compact = false
  state: DocumentHeadState = emptyDocumentHeadState()
  expanded = false
  private captionKind: "figure" | "table" = "figure"

  private dispatchAction(action: DocumentHeadAction) {
    this.dispatchEvent(new CustomEvent<DocumentHeadAction>("document-head-action", {
      detail: action,
      bubbles: true,
      composed: true,
    }))
  }

  private setField(field: DocumentHeadField, value: string) {
    this.dispatchAction({type: "setDocumentHeadField", field, value})
  }

  private handleCommonChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    this.setField(input.name as DocumentHeadField, input.value)
  }

  private handleComboboxChange(field: "license" | "language", event: Event) {
    const value = (event as CustomEvent<{value: string}>).detail.value
    this.setField(field, value)
  }

  private removeFieldButton(label: string, field: DocumentHeadField, value: string, alwaysVisible = false) {
    if((!this.expanded && !alwaysVisible) || !value) return nothing
    const entry = field === "language" ? undefined : this.state.elements.find(element => element.preset === field)
    return html`
      <span class="field-actions">
        <button
          class="field-action"
          type="button"
          aria-label=${t("Remove {label}", {label: t(label.toLocaleLowerCase())})}
          title=${t("Remove {label}", {label: t(label.toLocaleLowerCase())})}
          @click=${() => entry
            ? this.dispatchAction({type: "removeDocumentHeadElement", id: entry.id})
            : this.setField(field, "")}
        >×</button>
      </span>
    `
  }

  private renderCommon() {
    return html`
      <div class="common-grid" aria-label=${t("Common document metadata")}>
        ${this.commonTextField("Title", "title", this.state.title)}
        ${this.commonTextField("Author", "author", this.state.author)}
        <label class="common-field">
          <span class="field-label">${t("License")}</span>
          <span class="field-control">
            <document-head-combobox
              label=${t("License")}
              placeholder=${t("Enter a license")}
              .value=${this.state.license}
              .options=${documentLicenseOptions.options}
              .searchOptions=${documentLicenseOptions.searchOptions}
              @combobox-change=${(event: Event) => this.handleComboboxChange("license", event)}
            ></document-head-combobox>
            ${this.removeFieldButton("License", "license", this.state.license)}
          </span>
        </label>
        <label class="common-field">
          <span class="language-label"><span class="field-label">${t("Language")}</span>
            ${this.removeFieldButton("Language", "language", this.state.language)}</span>
          <span class="field-control">
            <document-head-combobox
              language-picker
              label=${t("Language")}
              placeholder=${t("Enter a language")}
              .value=${this.state.language}
              .options=${orderedLanguageOptions()}
              .formatValue=${documentLanguageName}
              @combobox-change=${(event: Event) => this.handleComboboxChange("language", event)}
            ></document-head-combobox>
          </span>
        </label>
      </div>
    `
  }

  protected updated() {
    // Set select values after their option children have been rendered.
    const config = this.captionConfig()
    for(const select of this.renderRoot.querySelectorAll<HTMLSelectElement>("select[data-caption-kind]")) {
      const kind = select.getAttribute("data-caption-kind") as "figure" | "table"
      select.value = config[kind].style
    }
  }

  private captionConfig() {
    const config = this.state.captionEnumeration ?? defaultCaptionEnumeration()
    return this.state.captionEnumeration ? config : {
      figure: {...config.figure, enabled: false}, table: {...config.table, enabled: false},
    }
  }

  private setCaptionSetting(kind: "figure" | "table", setting: Partial<CaptionSeries>, input?: HTMLInputElement | HTMLTextAreaElement) {
    const config = this.captionConfig()
    const value = {...config, [kind]: {...config[kind], ...setting}}
    const valid = isCaptionEnumeration(value)
    input?.setCustomValidity(valid ? "" : "Use a positive starting number and a label of at most 200 characters.")
    if(!valid) { input?.reportValidity(); return }
    this.dispatchAction({type: "setCaptionEnumeration", value})
  }

  private handleCaptionTabKeydown(event: KeyboardEvent) {
    const kind = event.key === "ArrowRight" || event.key === "End" ? "table"
      : event.key === "ArrowLeft" || event.key === "Home" ? "figure" : undefined
    if(!kind) return
    event.preventDefault()
    this.captionKind = kind
    void this.updateComplete.then(() => this.renderRoot.querySelector<HTMLButtonElement>(`#caption-tab-${kind}`)?.focus())
  }

  private renderCaptionEnumeration() {
    const config = this.captionConfig()
    const kind = this.captionKind
    const series = config[kind]
    const label = kind === "figure" ? t("Figures") : t("Tables")
    return html`<section class="caption-enumeration" aria-label=${t("Caption numbering")}>
      <h3>${t("Caption numbering")}</h3>
      <div class="caption-tabs" role="tablist" aria-label=${t("Caption type")} @keydown=${this.handleCaptionTabKeydown}>
        ${(["figure", "table"] as const).map(tabKind => html`<button class="caption-tab" type="button"
          id=${`caption-tab-${tabKind}`} role="tab" aria-selected=${String(kind === tabKind)}
          aria-controls="caption-panel" tabindex=${kind === tabKind ? "0" : "-1"}
          @click=${() => this.captionKind = tabKind}>${tabKind === "figure" ? t("Figures") : t("Tables")}</button>`)}
      </div>
      <div class="caption-panel" id="caption-panel" role="tabpanel" aria-labelledby=${`caption-tab-${kind}`}>
        <label><input type="checkbox" aria-label=${kind === "figure" ? t("Number figures") : t("Number tables")}
            .checked=${series.enabled}
            @change=${(event: Event) => this.setCaptionSetting(kind, {enabled: (event.target as HTMLInputElement).checked})}
        /> ${t("Automatic numbering")}</label>
        <label class="common-field"><span class="field-label">${t("Number format")}</span>
            <select class="common-control" data-ribbon-input-persistent data-caption-kind=${kind} aria-label=${t("{label} number format", {label})}
              @change=${(event: Event) => this.setCaptionSetting(kind, {style: (event.target as HTMLSelectElement).value as CaptionSeries["style"]})}>
              ${captionNumberStyles.map(style => html`<option value=${style}>${({decimal: "1, 2, 3", "lower-alpha": "a, b, c", "upper-alpha": "A, B, C", "lower-roman": "i, ii, iii", "upper-roman": "I, II, III"})[style]}</option>`)}
            </select>
        </label>
        <label class="common-field"><span class="field-label">${t("Start at")}</span>
            <input class="common-control" data-ribbon-input-persistent type="number" min="1" max="1000000" step="1" aria-label=${t("{label} start at", {label})}
              .value=${String(series.start)} @change=${(event: Event) => {
                const input = event.target as HTMLInputElement
                this.setCaptionSetting(kind, {start: input.valueAsNumber}, input)
              }} />
        </label>
        <label class="common-field"><span class="field-label">${t("Separator")}</span>
            <input class="common-control" data-ribbon-input-persistent aria-label=${t("{label} separator", {label})} .value=${series.separator}
              @change=${(event: Event) => this.setCaptionSetting(kind, {separator: (event.target as HTMLInputElement).value}, event.target as HTMLInputElement)} />
        </label>
        <label class="common-field"><span class="field-label">${t("Label")}</span>
            <input class="common-control" data-ribbon-input-persistent maxlength="200" aria-label=${t("{label} label", {label})}
              .value=${series.labels.default}
              @change=${(event: Event) => {
                const input = event.target as HTMLInputElement
                this.setCaptionSetting(kind, {labels: {default: input.value}}, input)
              }} />
        </label>
      </div>
    </section>`
  }

  private commonTextField(label: string, field: DocumentHeadField, value: string) {
    return html`
      <label class="common-field">
        <span class="field-label">${t(label)}</span>
        <span class="field-control">
          <input
            class="common-control"
            name=${field}
            aria-label=${t(label)}
            data-ribbon-input-persistent
            .value=${value}
            @change=${this.handleCommonChange}
          />
          ${this.removeFieldButton(label, field, value)}
        </span>
      </label>
    `
  }

  private renderAdvanced() {
    return html`
      <section class="advanced" aria-label=${t("Document options")}>
        <div class="advanced-metadata" aria-label=${t("Advanced metadata options")}>
          ${this.advancedTextField("Description", "description", this.state.description)}
          ${this.advancedTextField("Keywords", "keywords", this.state.keywords)}
          ${this.compact ? nothing : html`<span class="common-field generator-entry">
            <span class="field-label">${t("Generator")}</span>
            <span class="generator-control" role="textbox" aria-label=${t("Generator")} aria-readonly="true">
              <code>${this.state.generator || WEBWRITER_GENERATOR}</code>
            </span>
          </span>`}
        </div>
        ${this.renderCaptionEnumeration()}
      </section>
    `
  }

  private advancedTextField(label: string, field: "description" | "keywords", value: string) {
    if(field === "description") return html`<label class="common-field description-field">
      <span class="description-label"><span class="field-label">${t(label)}</span>
        ${this.removeFieldButton(label, field, value, true)}</span>
      <textarea class="common-control" name=${field} aria-label=${t(label)} rows="3" data-ribbon-input-persistent
        .value=${value} @change=${this.handleCommonChange}></textarea>
    </label>`
    return html`
      <label class="common-field">
        <span class="field-label">${t(label)}</span>
        <span class="field-control">
          <input
            class="common-control"
            name=${field}
            aria-label=${t(label)}
            data-ribbon-input-persistent
            .value=${value}
            @change=${this.handleCommonChange}
          />
          ${this.removeFieldButton(label, field, value, true)}
        </span>
      </label>
    `
  }

  render() {
    return this.mode === "advanced" ? this.renderAdvanced() : this.renderCommon()
  }
}

if(!customElements.get("document-head-combobox")) {
  customElements.define("document-head-combobox", DocumentHeadCombobox)
}

if(!customElements.get("document-head-editor")) {
  customElements.define("document-head-editor", DocumentHeadEditor)
}

declare global {
  interface HTMLElementTagNameMap {
    "document-head-combobox": DocumentHeadCombobox
    "document-head-editor": DocumentHeadEditor
  }
}
