import {html, nothing, type TemplateResult} from "lit"
import {repeat} from "lit/directives/repeat.js"
import {requestMedia} from "./index.js"
import {isBooleanOption, isNumberOption, isRecord, validWidgetNumber, formatWidgetDuration, parseWidgetDuration, widgetTreeLeaves, widgetOptionValue, type WidgetOptionTreeNode, type WidgetOptionValue, type WidgetOptionState, type WidgetActionState, type WidgetOptionGroupState} from "./widget-options.js"
import {defineLanguagePicker, type LanguagePicker} from "./language-picker.js"

export {widgetOptionControlStyles} from "./widget-option-controls.styles.js"

function widgetOptionInputValue(option: WidgetOptionState, target: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): WidgetOptionValue | undefined {
  if(isBooleanOption(option.type)) return (target as HTMLInputElement).checked
  if(option.type === "select" && option.multiple) {
    return Array.from((target as HTMLSelectElement).selectedOptions, choice => choice.value)
  }
  if(isNumberOption(option.type)) {
    if(!target.value.trim()) return null
    const value = option.type === "duration" ? parseWidgetDuration(target.value) : (target as HTMLInputElement).valueAsNumber
    if(!validWidgetNumber(option, value)) {
      target.setCustomValidity(option.steps?.length ? `Choose one of ${option.steps.join(", ")}`
        : "Enter a duration in seconds, m:ss, or h:mm:ss within the allowed range and step")
      target.reportValidity()
      return undefined
    }
    return value
  }
  if(option.type === "object" || option.type === "array") {
    if(!target.value.trim()) return null
    try {
      const value = widgetOptionValue(JSON.parse(target.value))
      if(option.type === "array" ? Array.isArray(value) : isRecord(value)) return value
      target.setCustomValidity(`Enter a JSON ${option.type}`)
    }
    catch { target.setCustomValidity("Enter valid JSON") }
    target.reportValidity()
    return undefined
  }
  return target.value
}

export function renderWidgetOptionField(
  option: WidgetOptionState,
  dispatch: (name: string, value: WidgetOptionValue) => void,
  fieldScope = "",
  editor?: {
    label: TemplateResult
    safeColor: (value: string) => string
    pickMedia?: (option: WidgetOptionState) => Promise<string | null>
  },
) {
  if(option.hidden) return nothing
  const locked = Boolean(option.disabled || option.readOnly)
  const commit = (value: WidgetOptionValue) => { if(!locked) dispatch(option.name, value) }
  const change = (event: Event) => {
    if(locked) return
    const target = event.currentTarget as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    if("setCustomValidity" in target) target.setCustomValidity("")
    if("checkValidity" in target && !target.checkValidity()) { target.reportValidity(); return }
    const value = widgetOptionInputValue(option, target)
    if(value !== undefined) commit(value)
  }
  const reason = typeof option.disabled === "string" ? option.disabled : undefined
  const help = html`${option.description ? html`<span class="develop-field-help">${option.description}</span>` : nothing}
    ${reason ? html`<span class="develop-field-help">${reason}</span>` : nothing}`
  const unit = option.unit ? html`<span class="widget-option-unit">${option.unit}</span>` : nothing
  const label = editor?.label ?? html`<span class="develop-field-label" id=${`widget-${fieldScope}${option.name}`}>${option.label}</span>`
  if(isBooleanOption(option.type)) return html`
    <label class="develop-field widget-option-checkbox" title=${reason ?? option.description ?? ""}>
      <input type="checkbox" class=${option.type === "switch" ? "editor-switch" : nothing} role=${option.type === "switch" ? "switch" : nothing}
        .checked=${option.value === true} ?disabled=${locked} @change=${change} />
      <span class="develop-field-label">${option.label}</span>${unit}
    </label>${help}
  `
  const text = option.value === null ? "" : typeof option.value === "object" ? JSON.stringify(option.value, undefined, 2) : String(option.value)
  if(option.type === "tree") {
    const selected = new Set(Array.isArray(option.value) ? option.value.filter((value): value is string => typeof value === "string") : [])
    const toggle = (values: string[], checked: boolean) => {
      const next = new Set(selected)
      for(const value of values) checked ? next.add(value) : next.delete(value)
      commit([...next])
    }
    const checkbox = (nodes: WidgetOptionTreeNode[], label: string, group?: string) => {
      const values = widgetTreeLeaves(nodes).map(node => node.value)
      const count = values.filter(value => selected.has(value)).length
      return html`<label><input type="checkbox" data-tree-group=${group ?? nothing} ?data-tree-select-all=${group === undefined}
        .checked=${values.length > 0 && count === values.length} .indeterminate=${count > 0 && count < values.length}
        ?disabled=${locked || !values.length} @click=${(event: Event) => event.stopPropagation()}
        @change=${(event: Event) => toggle(values, (event.currentTarget as HTMLInputElement).checked)} />${label}</label>`
    }
    const renderNodes = (nodes: WidgetOptionTreeNode[]): TemplateResult => html`<ul>${nodes.map(node => html`<li>
      ${node.children ? html`<details><summary>${checkbox(node.children, node.label, node.label)}</summary>
        ${renderNodes(node.children)}</details>` : html`<label title=${node.description ?? ""}>
        <input type="checkbox" data-value=${node.value} .checked=${selected.has(node.value!)} ?disabled=${locked}
          @change=${(event: Event) => toggle([node.value!], (event.currentTarget as HTMLInputElement).checked)} />${node.label}</label>`}
    </li>`)}</ul>`
    return html`<div class="develop-field widget-option-field">${label}
      <div class="widget-option-tree" role="group" aria-label=${option.label}>
        ${checkbox(option.tree ?? [], "Select all")}${renderNodes(option.tree ?? [])}
      </div>${help}</div>`
  }
  if(option.type === "radio" || option.type === "segmented") {
    const labelId = `widget-${fieldScope}${option.name}`
    return html`<div class="develop-field widget-option-field">
      ${label}
      <div class=${option.type === "segmented" ? "choice-group widget-option-segmented" : "widget-option-radios"}
        style=${option.type === "segmented" ? `--choice-columns: ${Math.max(1, Math.min(4, option.choices?.length ?? 1))}` : nothing}
        role="group" aria-labelledby=${labelId}>
        ${(option.choices ?? []).map(choice => option.type === "radio" ? html`
          <label><input type="radio" name=${labelId} value=${choice.value} .checked=${option.value === choice.value}
            ?disabled=${locked} @change=${() => commit(choice.value)} />${choice.label}</label>` : html`
          <button type="button" aria-pressed=${option.value === choice.value} title=${choice.description ?? choice.label}
            ?disabled=${locked} @click=${() => commit(choice.value)}>${choice.label}</button>`)}
      </div>${unit}${help}
    </div>`
  }
  let field
  if(option.type === "duration") {
    field = html`<input type="text" data-duration aria-label=${option.label} inputmode="decimal" .value=${typeof option.value === "number" ? formatWidgetDuration(option.value) : ""}
      placeholder=${option.placeholder ?? "m:ss"} min=${option.min ?? 0} max=${option.max ?? nothing} step=${option.step ?? nothing}
      ?disabled=${option.disabled} ?readonly=${option.readOnly} @change=${change} />`
  }
  else if(option.type === "reference" || option.type === "select") {
    const choices = option.choices ?? []
    const missing = Boolean(text && !choices.some(choice => choice.value === text))
    field = editor ? html`<style-combobox .label=${option.label} .editable=${false} .disabled=${locked}
      .multiple=${Boolean(option.multiple)} .values=${Array.isArray(option.value) ? option.value.map(String) : []}
      .value=${text} .placeholder=${option.placeholder ?? "Default"}
      .options=${[...(!option.multiple ? [{value: "", label: "Default"}] : []),
        ...(!option.multiple && missing ? [{value: text, label: option.type === "reference" ? `Missing reference: #${text}` : text,
          disabled: option.type === "reference"}] : []), ...choices]}
      @combobox-change=${(event: CustomEvent<{value: string, values?: string[]}>) => {
        event.stopPropagation()
        if(option.type === "reference" && event.detail.value && !choices.some(choice => choice.value === event.detail.value)) return
        const values = event.detail.values ?? []
        if(option.multiple) commit(choices.length ? values.filter(value => choices.some(choice => choice.value === value)) : values)
        else commit(event.detail.value || null)
      }}></style-combobox>` : html`<select aria-label=${option.label} ?multiple=${option.multiple} ?disabled=${locked} @change=${change}>
      ${option.multiple ? nothing : html`<option value="" .selected=${!text}>${option.placeholder ?? "Default"}</option>`}
      ${!option.multiple && missing ? html`<option .value=${text} .selected=${true} ?disabled=${option.type === "reference"}>${option.type === "reference" ? `Missing reference: #${text}` : text}</option>` : nothing}
      ${choices.map(choice => html`<option .value=${choice.value}
        .selected=${Array.isArray(option.value) ? option.value.includes(choice.value) : choice.value === text}>${choice.label}</option>`)}
    </select>`
  }
  else if(option.type === "range") {
    const steps = [...new Set(option.steps ?? [])].sort((a, b) => a - b)
      .filter(value => (option.min === undefined || value >= Number(option.min)) && (option.max === undefined || value <= Number(option.max)))
    const discrete = steps.length > 0
    const value = typeof option.value === "number" ? option.value : Number(option.min ?? steps[0] ?? 0)
    field = html`<input type="range" aria-label=${option.label} min=${discrete ? 0 : option.min ?? 0} max=${discrete ? steps.length - 1 : option.max ?? 100}
      step=${discrete ? 1 : option.step ?? 1} .value=${String(discrete ? Math.max(0, steps.indexOf(value)) : value)}
      aria-valuetext=${`${text}${option.unit ? ` ${option.unit}` : ""}`} ?disabled=${locked}
      @input=${(event: Event) => {
        const input = event.currentTarget as HTMLInputElement
        commit(discrete ? steps[Number(input.value)] : Number(input.value))
      }} /><output>${text}</output>`
  }
  else if(option.type === "color") {
    field = editor ? html`<ribbon-combobox variant="color" .name=${`widget-${fieldScope}${option.name}`} .label=${option.label}
      .value=${editor.safeColor(text)} .swatches=${option.swatches ?? []} .disabled=${locked}
      @ribbon-combobox-change=${(event: CustomEvent<{value: string}>) => {
        event.stopPropagation()
        commit(event.detail.value || null)
      }}></ribbon-combobox>` : html`<input type="color" aria-label=${option.label} .value=${text}
      ?disabled=${locked} @change=${change} />
      ${option.swatches?.length ? html`<select aria-label=${`${option.label} presets`} ?disabled=${locked} @change=${change}>
        <option value="" .selected=${!option.swatches.includes(text)}>Custom</option>
        ${option.swatches.map(color => html`<option .value=${color} .selected=${color === text}>${color}</option>`)}
      </select>` : nothing}`
  }
  else if(option.type === "media") {
    field = html`<div class="widget-option-media">
      <input type="url" aria-label=${option.label} .value=${text} placeholder=${option.placeholder ?? "https://…"}
        ?disabled=${option.disabled} ?readonly=${option.readOnly} @change=${change} />
      <button type="button" class="widget-option-media-pick" ?disabled=${locked}
        @click=${async (event: Event) => {
          const button = event.currentTarget as HTMLButtonElement
          const picked = editor?.pickMedia
            ? await editor.pickMedia(option)
            : await requestMedia(button, {media: option.media, accept: option.accept})
          if(picked !== null && !locked) commit(picked)
        }}>Choose…</button>
      ${text && !locked ? html`<button type="button" class="widget-option-media-clear" @click=${() => commit(null)}>Clear</button>` : nothing}
    </div>`
  }
  else if(option.type === "object" || option.type === "array") {
    field = html`<textarea data-json aria-label=${option.label} spellcheck="false" .value=${text} placeholder=${option.placeholder ?? ""}
      ?disabled=${option.disabled} ?readonly=${option.readOnly} @change=${change}></textarea>`
  }
  else if(option.type === "language") {
    defineLanguagePicker()
    field = html`<ww-language-picker .label=${option.label} .value=${text} .placeholder=${option.placeholder} .disabled=${locked}
      @change=${(event: Event) => commit((event.currentTarget as LanguagePicker).value || null)}></ww-language-picker>`
  }
  else if(option.type === "textarea") {
    field = html`<textarea aria-label=${option.label} .value=${text} placeholder=${option.placeholder ?? ""}
      ?disabled=${option.disabled} ?readonly=${option.readOnly}
      minlength=${option.minlength ?? nothing} maxlength=${option.maxlength ?? nothing} @change=${change}></textarea>`
  }
  else {
    field = html`<input type=${option.type} aria-label=${option.label} .value=${text} placeholder=${option.placeholder ?? ""}
      ?disabled=${option.disabled} ?readonly=${option.readOnly}
      min=${option.min ?? nothing} max=${option.max ?? nothing} step=${option.steps?.length ? "any" : option.step ?? (option.type === "number" ? "any" : nothing)}
      pattern=${option.pattern ?? nothing} minlength=${option.minlength ?? nothing} maxlength=${option.maxlength ?? nothing}
      @change=${change} />`
  }
  return html`<div class="develop-field widget-option-field">${label}
    <span class="widget-option-value">${field}${unit}</span>${help}</div>`
}

export function renderWidgetOptions(
  options: WidgetOptionState[],
  actions: WidgetActionState[],
  groups: readonly WidgetOptionGroupState[],
  renderField: (option: WidgetOptionState) => TemplateResult | typeof nothing,
  renderActions: (actions: WidgetActionState[]) => TemplateResult | typeof nothing,
) {
  type Control = WidgetOptionState | WidgetActionState
  type Group = WidgetOptionGroupState & {items: Control[]}
  type Item = Control | Group
  const byOrder = (a: Item, b: Item) => (a.order ?? Infinity) - (b.order ?? Infinity)
  const sections = new Map(groups.map(group => [group.name, {...group, items: [] as Control[]}]))
  const top: Item[] = []
  for(const control of [...options, ...actions].sort(byOrder)) {
    if(control.hidden) continue
    const group = control.group ? sections.get(control.group) : undefined
    if(group) group.items.push(control)
    else top.push(control)
  }
  for(const group of sections.values()) if(group.items.length) top.push(group)
  if(!top.length) return nothing
  top.sort(byOrder)

  // Group only adjacent buttons. A field or disclosure breaks a button row.
  function rows(items: Item[]): ReturnType<typeof repeat> {
    const result: (WidgetOptionState | Group | WidgetActionState[])[] = []
    for(const entry of items) {
      if("attribute" in entry || "items" in entry) result.push(entry)
      else {
        const last = result.at(-1)
        if(Array.isArray(last)) last.push(entry)
        else result.push([entry])
      }
    }
    return repeat(result, item => Array.isArray(item) ? "buttons:" + item[0].name
      : ("attribute" in item ? "field:" : "group:") + item.name, item => {
      if(Array.isArray(item)) return renderActions(item)
      if("attribute" in item) return renderField(item)
      const content = html`
        ${item.description ? html`<p class="develop-field-help">${item.description}</p>` : nothing}
        <div class="widget-option-group-fields">${rows(item.items)}</div>`
      return html`<section class="widget-option-group" data-group=${item.name}>
        ${item.open === undefined ? html`<strong>${item.label}</strong>${content}`
        : html`<details .open=${item.open}><summary>${item.label}</summary>${content}</details>`}
      </section>`
    })
  }
  return html`<div class="widget-options">${rows(top)}</div>`
}
