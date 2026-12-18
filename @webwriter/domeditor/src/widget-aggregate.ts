import type {AggregateContext as WidgetAggregateContext, AggregateSample as WidgetAggregateSample, WidgetDataSnapshot} from "../../widget/aggregate"

export type {WidgetAggregateContext, WidgetAggregateSample, WidgetDataSnapshot}

type AggregateBase = {
  /** Stable selector ID. Defaults to the shape, so repeated shapes need IDs. */
  id?: string
  title?: string
  /** Extract one response; return undefined to omit an unanswered sample. */
  value?: (data: unknown, sample: WidgetAggregateSample) => unknown
  /** Explicit correct/reference value in the extracted value's format. */
  reference?: unknown
}
export type WidgetAggregateItem = Readonly<{id: string; label: string}>
export type WidgetAggregateConfig = AggregateBase & (
  | {shape: "selection"; items: readonly WidgetAggregateItem[]}
  | {shape: "number"; bins?: number}
  | {shape: "text"}
  | {shape: "custom"; element: string}
)
export type WidgetAggregateDeclarations = WidgetAggregateConfig | readonly WidgetAggregateConfig[]
export type WidgetAggregateDeclaration = WidgetAggregateDeclarations | ((context: WidgetAggregateContext) => WidgetAggregateDeclarations)
export type WidgetAggregateOption = Readonly<{id: string; title: string}>
export type ResolvedWidgetAggregateDeclaration = Readonly<{id: string; title: string; config: WidgetAggregateConfig}>
export type WidgetAggregateParticipant = {id: string; name: string; snapshot?: {data?: WidgetDataSnapshot; html?: string; state?: unknown}}
export type LiveWidgetView = "aggregate" | "thumbnails" | "individual"
export type LiveWidgetAggregateInput = {
  path: number[]
  id?: string
  aggregateId?: string
  view: LiveWidgetView
  participants: WidgetAggregateParticipant[]
}

export function freezeSnapshot<T>(value: T): T {
  if(value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value)
    Object.values(value).forEach(freezeSnapshot)
  }
  return value
}

export function aggregateContext(widget: {id: string; attributes: Record<string, string>; html: string}, participants: WidgetAggregateParticipant[]): WidgetAggregateContext {
  const samples = new Map<string, WidgetAggregateSample>()
  let missing = 0
  for(const participant of participants) {
    const data = participant.snapshot?.data
    if(data?.status !== "ready" || data.format !== "json" || typeof data.text !== "string" || data.mode === "group" && !data.scopeId) { missing++; continue }
    try {
      const value: unknown = JSON.parse(data.text || "{}")
      // Shared scopes are response units. Never infer group identity from equal answers.
      const id = data.mode === "all" || data.mode === "group"
        ? JSON.stringify([data.mode, data.scopeId ?? "all"]) : JSON.stringify([data.mode, participant.id])
      const previous = samples.get(id)
      samples.set(id, {id, value, data: {...data}, learners: [...previous?.learners ?? [], participant.id]})
    }
    catch { missing++ }
  }
  return freezeSnapshot({
    widget: {...widget, attributes: {...widget.attributes}},
    participants: participants.map(({id, name}) => ({id, name})),
    samples: [...samples.values()],
    missing,
  })
}

const supportedAggregateShapes = ["selection", "number", "text", "custom"] as const
const isAggregateConfig = (config: unknown): config is WidgetAggregateConfig => {
  if(!config || typeof config !== "object") return false
  const shape = (config as {shape?: unknown}).shape
  return typeof shape === "string" && (supportedAggregateShapes as readonly string[]).includes(shape)
}

/** Evaluate declarations and expose supported choices without validating shape-specific data. */
export function aggregateDeclarations(widget: Element, context: WidgetAggregateContext): ResolvedWidgetAggregateDeclaration[] {
  const declaration = (widget.constructor as typeof HTMLElement & {aggregate?: WidgetAggregateDeclaration}).aggregate
  const declared = typeof declaration === "function" ? declaration(context) : declaration
  if(declared === undefined || declared === null) return []
  const configs = Array.isArray(declared) ? declared : [declared]
  if(configs.length > 50) throw new TypeError("Invalid aggregate declarations: maximum is 50")
  const entries: ResolvedWidgetAggregateDeclaration[] = []
  const ids = new Set<string>()
  for(const candidate of configs) {
    if(!isAggregateConfig(candidate)) continue
    const config = candidate
    const id = config.id ?? config.shape
    if(typeof id !== "string" || !id.trim() || id.length > 128) throw new TypeError("Invalid aggregate declaration ID")
    if(config.title !== undefined && typeof config.title !== "string") throw new TypeError("Invalid aggregate declaration title")
    if(ids.has(id)) throw new TypeError("Duplicate aggregate declaration ID")
    ids.add(id)
    entries.push({id, title: config.title || config.shape, config})
  }
  return entries
}

/** Reject malformed selected declarations before constructing a visualization. */
export function resolveAggregate(widget: Element, context: WidgetAggregateContext, aggregateId?: string, declarations: ReturnType<typeof aggregateDeclarations> = aggregateDeclarations(widget, context)) {
  const selected = declarations.find(declaration => declaration.id === aggregateId) ?? declarations[0]
  if(!selected) return null
  const {config, id: selectedId} = selected
  if(config.value !== undefined && typeof config.value !== "function") throw new TypeError("Invalid aggregate value extractor")
  if(config.shape === "selection") {
    if(!Array.isArray(config.items) || config.items.length === 0 || config.items.length > 200
      || config.items.some(item => !item || typeof item.id !== "string" || typeof item.label !== "string")
      || new Set(config.items.map(item => item.id)).size !== config.items.length) throw new TypeError("Invalid aggregate items")
  }
  if(config.shape === "custom" && (typeof config.element !== "string" || !/^[a-z][a-z0-9]*(-[a-z0-9]+)+$/.test(config.element))) throw new TypeError("Invalid aggregate element")
  const samples: WidgetAggregateSample[] = []
  let missing = context.missing
  for(const sample of context.samples) {
    const value = config.value ? config.value(sample.value, sample) : sample.value
    if(value === undefined) missing += sample.learners.length
    // The extractor can return an object the widget still owns.
    else samples.push(value === sample.value ? sample : {...sample, value: structuredClone(value)})
  }
  return {
    config,
    values: samples.map(sample => sample.value),
    context: freezeSnapshot({...context, samples, missing,
      ...(config.reference !== undefined ? {reference: structuredClone(config.reference)} : {})}),
    options: declarations.map(({id, title}) => ({id, title})),
    selectedId,
  }
}
