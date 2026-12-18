import {aggregateContext, aggregateDeclarations, resolveAggregate} from "./widget-aggregate"
import type {LiveWidgetAggregateInput, WidgetAggregateContext, WidgetAggregateConfig, WidgetAggregateOption} from "./widget-aggregate"
import {scopedWidgetDataBlock, stripActiveContent} from "./active-content"
import {createAnchorPositioner} from "./anchor-positioning.js"

export type LiveWidgetAggregateOptions = {path: number[]; options: WidgetAggregateOption[]; selectedId?: string}

type ResolvedAggregate = NonNullable<ReturnType<typeof resolveAggregate>>
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value)
const gridSize = (value: number | undefined, fallback: number) => finite(value) ? Math.max(1, Math.min(40, Math.round(value))) : fallback

/** Editor-owned views, mounted exclusively in the preview body's shadow appendix. */
export class WidgetAggregateViews {
  private layer?: HTMLElement
  private panels = new Map<string, {element: HTMLElement; widget: Element; input: LiveWidgetAggregateInput; constructor: Function; signature?: string}>()
  private positioner?: ReturnType<typeof createAnchorPositioner>

  constructor(readonly root: Document) {}

  private element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) {
    const element = this.root.createElement(tag)
    if(text !== undefined) element.textContent = text
    return element
  }

  private mount() {
    if(this.layer) return this.layer
    const body = this.root.body
    const appendix = body.shadowRoot ?? body.attachShadow({mode: "open"})
    if(!appendix.querySelector('slot:not([name])')) appendix.prepend(this.element("slot"))
    const layer = this.element("div")
    layer.className = "◆live-aggregates"
    const shadow = layer.attachShadow({mode: "open"})
    const style = this.element("style")
    style.textContent = `
      :host { position:fixed; inset:0; pointer-events:none; z-index:2147483639; font:14px/1.45 system-ui,sans-serif; color:#25364a; }
      * { box-sizing:border-box; }
      section { position:absolute; overflow:auto; overscroll-behavior:contain; pointer-events:auto; border:1px solid #cbd5e1; border-radius:8px; background:#fff; box-shadow:0 2px 8px #0f172a1a; padding:12px; }
      h3 { margin:0 0 4px; font-size:15px; line-height:1.3; overflow-wrap:anywhere; }
      p { margin:4px 0 10px; color:#64748b; font-size:12px; }
      .rows { display:grid; gap:7px; }
      .row { display:grid; grid-template-columns:minmax(60px,1fr) minmax(45px,2fr) auto; gap:8px; align-items:center; }
      .label { overflow-wrap:anywhere; min-width:0; }
      .track { height:16px; background:#eef2f7; border-radius:4px; overflow:hidden; }
      .bar { height:100%; background:#2879d9; min-width:0; }
      .reference { background:#19965f; }
      ul { padding-left:20px; margin:8px 0; overflow-wrap:anywhere; }
      .thumbnails { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(140px,100%),1fr)); gap:8px; }
      figure { margin:0; padding:7px; border:1px solid #cbd5e1; border-radius:5px; min-width:0; overflow:hidden; }
      figcaption { font-size:12px; font-weight:600; margin-top:4px; overflow-wrap:anywhere; }
      .thumbnail { height:110px; overflow:hidden; pointer-events:none; }
      .thumbnail > * { transform:scale(.5); transform-origin:top left; width:200%; max-width:none; }
      pre { margin:0; white-space:pre-wrap; overflow-wrap:anywhere; font-size:11px; }
    `
    shadow.append(style)
    appendix.append(layer)
    this.layer = layer
    this.positioner ??= createAnchorPositioner(this.root)
    return layer
  }

  update(inputs: LiveWidgetAggregateInput[], findWidget: (input: LiveWidgetAggregateInput) => Element | null) {
    const keys = new Set<string>()
    const choices: LiveWidgetAggregateOptions[] = []
    for(const input of inputs) {
      const key = JSON.stringify(input.path)
      const widget = findWidget(input)
      if(!widget?.isConnected) continue
      let context: WidgetAggregateContext | undefined
      let declarations: ReturnType<typeof aggregateDeclarations> = []
      try {
        context = aggregateContext({id: widget.id, attributes: Object.fromEntries(Array.from(widget.attributes, attribute => [attribute.name, attribute.value])), html: widget.outerHTML}, input.participants)
        declarations = aggregateDeclarations(widget, context)
      }
      catch { /* Invalid declarations fall back to snapshots. */ }
      const selected = declarations.find(option => option.id === input.aggregateId) ?? declarations[0]
      choices.push({path: input.path, options: declarations.map(({id, title}) => ({id, title})), selectedId: selected?.id})
      if(input.view === "individual") continue
      keys.add(key)
      let panel = this.panels.get(key)
      if(panel && panel.widget !== widget) {
        this.positioner?.release(panel.element)
        panel?.element.remove()
        panel = undefined
      }
      if(!panel) {
        const element = this.element("section")
        element.setAttribute("aria-label", `Live responses for ${widget.id || widget.localName}`)
        this.mount().shadowRoot!.append(element)
        panel = {element, widget, input, constructor: widget.constructor}
        this.panels.set(key, panel)
        this.positioner?.bind(element, widget,
          "left:max(8px,min(anchor(left),calc(100vw - min(max(anchor-size(width),220px),calc(100vw - 16px)) - 8px)));top:anchor(top);width:min(max(anchor-size(width),220px),calc(100vw - 16px));height:max(anchor-size(height),180px);position-visibility:anchors-visible;")
      }
      // Pointer/cursor steps do not reconstruct widget previews or custom renderers.
      const signature = JSON.stringify([input, widget.outerHTML])
      if(panel.constructor === widget.constructor && panel.signature === signature && panel.element.childElementCount) continue
      panel.signature = signature
      panel.input = input
      panel.constructor = widget.constructor
      this.render(panel.element, widget, input, context, declarations)
    }
    for(const [key, panel] of this.panels) if(!keys.has(key)) {
      this.positioner?.release(panel.element)
      panel.element.remove()
      this.panels.delete(key)
    }
    if(!this.panels.size) this.destroy()
    else this.positioner?.refresh()
    return choices
  }

  private render(panel: HTMLElement, widget: Element, input: LiveWidgetAggregateInput, context: WidgetAggregateContext | undefined, declarations: ReturnType<typeof aggregateDeclarations>) {
    panel.replaceChildren()
    try {
      const resolved = input.view === "aggregate" && context ? resolveAggregate(widget, context, input.aggregateId, declarations) : null
      if(!resolved) return this.thumbnails(panel, input, context ?? {missing: input.participants.length})
      const {config, context: ready} = resolved
      panel.append(this.element("h3", config.title || "Class responses"), this.element("p", `${ready.samples.length} independent responses · ${ready.participants.length} learners${ready.missing ? ` · ${ready.missing} unavailable` : ""}`))
      if(!ready.samples.length && config.shape !== "custom") { panel.append(this.element("p", "Waiting for ready widget data.")); return }
      this.visualization(panel, widget, resolved)
    }
    catch {
      panel.replaceChildren()
      this.thumbnails(panel, input, context ?? {missing: input.participants.length}, "Aggregate unavailable. Showing individual snapshots.")
    }
  }

  private rows(panel: HTMLElement, entries: {label: string; count: number; reference?: boolean}[]) {
    const rows = this.element("div")
    rows.className = "rows"
    const max = Math.max(1, ...entries.map(entry => entry.count))
    for(const entry of entries) {
      const row = this.element("div"), text = this.element("span", entry.label), track = this.element("div"), bar = this.element("div")
      row.className = "row"; text.className = "label"; track.className = "track"
      bar.className = entry.reference ? "bar reference" : "bar"
      bar.style.width = `${entry.count / max * 100}%`
      if(entry.reference) text.append(" ✓")
      track.append(bar)
      row.append(text, track, this.element("strong", String(Number(entry.count.toPrecision(3)))))
      rows.append(row)
    }
    panel.append(rows)
  }

  private visualization(panel: HTMLElement, widget: Element, {config, values, context}: ResolvedAggregate) {
    if(config.shape === "selection") {
      if(values.some(value => typeof value !== "string" && (!Array.isArray(value) || value.some(id => typeof id !== "string")))) throw new TypeError("Selection requires item IDs")
      const ids = values.map(value => new Set(Array.isArray(value) ? value : [value]))
      const known = new Set(config.items.map(item => item.id))
      if(ids.some(set => [...set].some(id => !known.has(id)))) throw new TypeError("Unknown selection item")
      const reference = new Set(Array.isArray(config.reference) ? config.reference : [config.reference])
      this.rows(panel, config.items.map(item => ({label: item.label, count: ids.filter(set => set.has(item.id)).length, reference: reference.has(item.id)})))
    }
    else if(config.shape === "number") this.numbers(panel, config, values)
    else if(config.shape === "text") {
      if(values.some(value => typeof value !== "string")) throw new TypeError("Text requires strings")
      const words = new Map<string, number>()
      const list = this.element("ul")
      values.forEach((value, index) => {
        list.append(this.element("li", `${this.sampleNames(context, index)}: ${value}`))
        for(const word of (value as string).toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) words.set(word, (words.get(word) ?? 0) + 1)
      })
      this.rows(panel, [...words].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10).map(([word, count]) => ({label: word, count})))
      panel.append(list)
    }
    else if(config.shape === "custom") {
      const scoped = (widget.shadowRoot as ShadowRoot & {customElementRegistry?: CustomElementRegistry} | null)?.customElementRegistry
      const registry = scoped?.get(config.element) ? scoped : this.root.defaultView?.customElements
      if(!registry?.get(config.element)) throw new TypeError("Aggregate element is not registered")
      const renderer = this.root.createElement(config.element, {customElementRegistry: registry} as ElementCreationOptions) as HTMLElement & {aggregate: WidgetAggregateContext}
      renderer.aggregate = context
      panel.append(renderer)
    }
  }

  private sampleNames(context: WidgetAggregateContext, index: number) {
    return context.samples[index].learners.map(id => context.participants.find(participant => participant.id === id)?.name ?? id).join(", ")
  }

  private numbers(panel: HTMLElement, config: Extract<WidgetAggregateConfig, {shape: "number"}>, values: unknown[]) {
    if(!values.every(finite)) throw new TypeError("Number requires finite numeric values")
    const sorted = [...values].sort((a, b) => a - b)
    const unique = [...new Set(sorted)]
    const min = sorted[0], max = sorted.at(-1)!
    const median = (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2
    panel.append(this.element("p", `Median ${median}${finite(config.reference) ? ` · reference ${config.reference}` : ""}`))
    if(unique.length <= 12 && config.bins === undefined) {
      this.rows(panel, unique.map(value => ({label: String(value), count: values.filter(item => item === value).length, reference: value === config.reference})))
    }
    else {
      const count = gridSize(config.bins, 10), step = (max - min) / count || 1
      this.rows(panel, Array.from({length: count}, (_, i) => ({
        label: `${Number((min + i * step).toPrecision(4))}–${Number((min + (i + 1) * step).toPrecision(4))}`,
        count: values.filter(value => Math.min(count - 1, Math.floor((value - min) / step)) === i).length,
        reference: finite(config.reference) && config.reference >= min && config.reference <= max && Math.min(count - 1, Math.floor((config.reference - min) / step)) === i,
      })))
    }
  }

  private thumbnails(panel: HTMLElement, input: LiveWidgetAggregateInput, context: {missing: number}, message?: string) {
    panel.append(this.element("h3", "Learner snapshots"), this.element("p", message ?? `${input.participants.length} learners`))
    const grid = this.element("div")
    grid.className = "thumbnails"
    for(const participant of input.participants) {
      const figure = this.element("figure"), preview = this.element("div")
      preview.className = "thumbnail"
      preview.inert = true
      const snapshot = participant.snapshot
      if(snapshot?.html) {
        const template = this.element("template")
        template.innerHTML = snapshot.html
        stripActiveContent(template.content)
        const clone = template.content.firstElementChild
        if(clone?.localName.includes("-")) {
          const data = snapshot.data
          const block = scopedWidgetDataBlock(clone)
          if(block && data?.status === "ready" && typeof data.text === "string") block.textContent = data.text
          // Shadow-only clones have no writable data binding. Legacy public
          // properties remain supported only on these isolated copies.
          preview.append(clone)
          if(snapshot.state && typeof snapshot.state === "object") {
            for(const [key, value] of Object.entries(snapshot.state)) {
              const native = this.root.defaultView!.HTMLElement.prototype
              if(key.startsWith("on") || key in native || ["__proto__", "constructor", "prototype"].includes(key)) continue
              try { (clone as unknown as Record<string, unknown>)[key] = value }
              catch { /* Read-only widget properties remain untouched. */ }
            }
          }
        }
      }
      if(!preview.childElementCount) preview.append(this.element("pre", snapshot?.data?.text ?? "No snapshot yet"))
      figure.append(preview, this.element("figcaption", participant.name))
      grid.append(figure)
    }
    panel.append(grid)
    if(context.missing) panel.append(this.element("p", `${context.missing} learners have no ready aggregate data.`))
  }

  destroy() {
    this.positioner?.destroy()
    this.positioner = undefined
    this.panels.clear()
    this.layer?.remove()
    this.layer = undefined
  }
}
