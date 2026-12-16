import {html, nothing, type TemplateResult} from "lit"
import {normalizeURLInput} from "../url-input.js"
import type {ElementStyleState, ListSelectionState} from "../editor-bridge"
import {elementStyleCategories, specializedStyleDefinitions} from "../element-styles"
import type {MediaAttributeOption} from "../media"
import {ribbonIcon} from "../ribbon-icons"
import {t} from "../site-language"
import "./element-style-editor"

/** The Edit pane and permission reader share these controls. The enclosing
 * surface resolves targets and decides which commands it can offer. */
export const toolboxStyleProperties = ["background-color", "color", "border-width", "border-radius", "padding", "width", "height", "margin", "opacity", "box-shadow", "filter"]
export const toolboxStyleDefinitions = [...specializedStyleDefinitions, ...elementStyleCategories.flatMap(category => [...category.basic, ...category.advanced])]

export function renderToolboxStyles(style: ElementStyleState, selectionKey: string, layout: TemplateResult | typeof nothing = nothing) {
  return html`
    <element-style-editor mode="compact" orientation="vertical" show-presets
      .selectionKey=${selectionKey} .propertyNames=${[]} .state=${style}></element-style-editor>
    ${layout}
    <element-style-editor slot="more" mode="compact" orientation="vertical"
      .selectionKey=${selectionKey} .propertyNames=${toolboxStyleProperties} .state=${style}></element-style-editor>
  `
}

export function renderDetailsOpen(open: boolean, change: (input: HTMLInputElement, value: "" | null) => void) {
  return html`<label class="specialized-widget-primary details-open-default">
    <input type="checkbox" data-ribbon-input-persistent .checked=${open} @change=${(event: Event) => {
      const input = event.currentTarget as HTMLInputElement
      change(input, input.checked ? "" : null)
    }}>${t("Open by default")}
  </label>`
}

export function renderHeadingLevel(localName: string, change: (level: "h1" | "h2" | "h3" | "h4" | "h5" | "h6") => void) {
  return html`<div class="specialized-widget-primary heading-level"><div class="develop-field">
    <span class="field-label" id=${`heading-level-${localName}`}>${t("Level")}</span>
    <div class="specialized-choice-group" style="--choice-columns: 3" role="group" aria-labelledby=${`heading-level-${localName}`}>
      ${([1, 2, 3, 4, 5, 6] as const).map(level => html`<button type="button"
        ?data-top-right=${level === 3} ?data-bottom-left=${level === 4}
        aria-label=${t("Heading {level}", {level})} title=${t("Heading {level}", {level})} aria-pressed=${localName === `h${level}`}
        @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
        @click=${() => change(`h${level}`)}><span aria-hidden="true">${ribbonIcon(`Heading ${level}`)}</span></button>`)}
    </div>
  </div></div>`
}

export function renderListIndent(change: (label: "outdentListItems" | "indentListItems") => void) {
  return html`<div class="specialized-widget-primary list-indent">
    <div class="specialized-choice-group" style="--choice-columns: 2" role="group" aria-label=${t("List indentation")}>
      <button type="button" data-bottom-left aria-label=${t("Dedent")} title=${t("Dedent")}
        @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
        @click=${() => change("outdentListItems")}><span aria-hidden="true">${ribbonIcon("ArrowLeft")}</span>${t("Dedent")}</button>
      <button type="button" data-top-right aria-label=${t("Indent")} title=${t("Indent")}
        @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
        @click=${() => change("indentListItems")}>${t("Indent")}<span aria-hidden="true">${ribbonIcon("ArrowRight")}</span></button>
    </div>
  </div>`
}

export function renderListType(localName: string, scopes: {localName: string}[], change: (type: "ul" | "ol") => void) {
  return html`<div class="specialized-widget-primary list-type"><div class="develop-field">
    <span class="field-label" id=${`list-type-${localName}`}>${t("Type")}</span>
    <div class="specialized-choice-group" style="--choice-columns: 2" role="group" aria-labelledby=${`list-type-${localName}`}>
      ${(["ul", "ol"] as const).map(type => html`<button type="button"
        ?data-top-right=${type === "ol"} ?data-bottom-left=${type === "ul"}
        aria-label=${type === "ul" ? t("List") : t("Enumeration")} title=${type === "ul" ? t("List") : t("Enumeration")}
        aria-pressed=${scopes.every(scope => scope.localName === type)}
        @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
        @click=${() => change(type)}><span aria-hidden="true">${ribbonIcon(type === "ul" ? "List" : "Enumeration")}</span></button>`)}
    </div>
  </div></div>`
}

export function renderMediaAttributeField(
  option: MediaAttributeOption,
  {
    attributes,
    label,
    onChange,
    disabled = false,
    selectFallback = "",
    className = "media-attribute",
  }: {
    attributes: Record<string, string>
    label: string
    onChange: (event: Event) => void
    disabled?: boolean
    selectFallback?: string
    className?: string
  },
) {
  if(option.kind === "boolean") return html`
    <label class=${`${className} media-attribute-boolean`}>
      <input
        type="checkbox"
        data-ribbon-input-persistent
        aria-label=${label}
        .checked=${Object.hasOwn(attributes, option.name)}
        ?disabled=${disabled}
        @change=${onChange}
      />
      <span>${t(option.label)}</span>
    </label>
  `
  if(option.kind === "select") return html`
    <label class=${className}>
      <span>${t(option.label)}</span>
      <select
        data-ribbon-input-persistent
        aria-label=${label}
        ?disabled=${disabled}
        @change=${onChange}
      >
        ${option.options?.map(item => html`
          <option
            value=${item.value}
            ?selected=${item.value === (attributes[option.name] ?? selectFallback)}
          >${t(item.label)}</option>
        `)}
      </select>
    </label>
  `
  return html`
    <label class=${className}>
      <span>${t(option.label)}</span>
      <input
        data-ribbon-input-persistent
        type=${option.kind === "number" ? "number" : "text"}
        inputmode=${option.kind === "url" ? "url" : nothing}
        aria-label=${label}
        placeholder=${option.translatePlaceholder ? t(option.placeholder ?? "") : option.placeholder ?? ""}
        .value=${attributes[option.name] ?? ""}
        ?disabled=${disabled}
        @input=${clearMediaSourceError}
        @change=${onChange}
      />
    </label>
  `
}

export function clearMediaSourceError(event: Event) {
  const input = event.currentTarget as HTMLInputElement
  if(!input.hasAttribute("aria-invalid")) return
  input.setCustomValidity("")
  input.removeAttribute("aria-invalid")
  input.title = input.value
}

export function renderQuoteCitation(value: string, change: (value: string) => void) {
  return html`
    <label class="mark-attribute">
      <span>${t("Citation")}</span>
      <input
        inputmode="url"
        placeholder="https://…"
        .value=${value}
        @change=${(event: Event) => change(normalizeURLInput((event.currentTarget as HTMLInputElement).value))}
      />
    </label>
  `
}

export function renderOrderedList(
  ordered: NonNullable<ListSelectionState["ordered"]>,
  change: (name: "start" | "value" | "type" | "reversed", value: string | null) => void,
  numberInput: (name: "start" | "value", value: string, placeholder: string) => TemplateResult,
  select: (label: string, value: string, options: {value: string, label: string}[], disabled: boolean, change: (value: string) => void) => TemplateResult,
) {
  return html`
    <label class="mark-attribute">
      <span>${t("Start at")}</span>
      ${numberInput("start", ordered.start, "Automatic")}
    </label>
    <label class="mark-attribute">
      <span>${t("Numbering")}</span>
      ${select("Numbering", ordered.numbering,
        [{value: "", label: "Automatic"}, {value: "1", label: "1, 2, 3"}, {value: "a", label: "a, b, c"},
          {value: "A", label: "A, B, C"}, {value: "i", label: "i, ii, iii"}, {value: "I", label: "I, II, III"}],
        false, value => change("type", value))}
    </label>
    <label class="mark-attribute">
      <span>${t("Count backwards")}</span>
      <input
        type="checkbox"
        .checked=${ordered.reversed}
        @change=${(event: Event) => change("reversed", (event.currentTarget as HTMLInputElement).checked ? "" : null)}
      />
    </label>
    ${ordered.itemValue !== undefined ? html`
      <label class="mark-attribute">
        <span>${t("Item number")}</span>
        ${numberInput("value", ordered.itemValue, "Continue sequence")}
      </label>
    ` : ""}
  `
}

export function renderTableInsertion(active: boolean, toolboxGrid = false, splitCells: TemplateResult | typeof nothing = nothing) {
  return html`
    <ribbon-button label="Column left" action="table-column-left" icon="TableColumnLeft" variant=${toolboxGrid ? "table-structure" : nothing} ?disabled=${!active}></ribbon-button>
    <ribbon-button label="Row above" action="table-row-above" icon="TableRowAbove" variant=${toolboxGrid ? "table-structure" : nothing} ?disabled=${!active}></ribbon-button>
    <ribbon-button label="Column right" action="table-column-right" icon="TableColumnRight" variant=${toolboxGrid ? "table-structure" : nothing} ?disabled=${!active}></ribbon-button>
    ${splitCells}
    <ribbon-button label="Row below" action="table-row-below" icon="TableRowBelow" variant=${toolboxGrid ? "table-structure" : nothing} ?disabled=${!active}></ribbon-button>
  `
}
