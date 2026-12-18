import {localizedText} from "./locale.js"

export {formatDuration as formatWidgetDuration, parseDuration as parseWidgetDuration} from "./duration.js"
export {localizedText}

/** JSON-compatible option value, as shown and edited by the options panel. */
export type WidgetOptionValue = string | number | boolean | null | WidgetOptionValue[] | {[key: string]: WidgetOptionValue}

export const widgetOptionTypes = [
  "text", "textarea", "language", "checkbox", "switch", "number", "range", "duration",
  "date", "datetime-local", "email", "password", "tel", "time", "url",
  "object", "array", "color", "media", "select", "radio", "segmented", "tree", "reference",
] as const
export type WidgetOptionType = typeof widgetOptionTypes[number]
export const isBooleanOption = (type: unknown) => type === "checkbox" || type === "switch"
export const isNumberOption = (type: unknown) => type === "number" || type === "range" || type === "duration"
export const isTemporalOption = (type: unknown) => type === "date" || type === "datetime-local" || type === "time"

/** Hierarchy is presentation; only leaf values are stored. */
export type WidgetOptionTreeNode = {
  label: string
  description?: string
  value?: string
  children?: WidgetOptionTreeNode[]
}

/** Check the selected file against the same accept list as the native picker. */
export function acceptsWidgetFile(file: File, accept?: string) {
  if(!accept?.trim()) return true
  const type = file.type.split(";", 1)[0].trim().toLowerCase()
  return accept.toLowerCase().split(",").some(entry => {
    const key = entry.trim()
    return key.startsWith(".") ? file.name.toLowerCase().endsWith(key)
      : key.endsWith("/*") ? type.startsWith(key.slice(0, -1)) : !!type && type === key
  })
}

type Availability = {
  order?: number
  hidden?: boolean
  disabled?: boolean | string
  readOnly?: boolean
}

export type WidgetOptionGroupState = {
  name: string
  label: string
  description?: string
  order?: number
  open?: boolean
}

declare global {
  interface DocumentEventMap { optionschange: Event }
}

/** One option of the selected widget, normalized from a `LitElementWw`
 * `OptionDeclaration`. */
export type WidgetOptionState = Availability & {
  name: string
  type: WidgetOptionType
  label: string
  description?: string
  placeholder?: string
  /** Reflected attribute, or null when the option is a property only. */
  attribute: string | null
  value: WidgetOptionValue
  inverted?: boolean
  min?: number | string
  max?: number | string
  step?: number
  pattern?: string
  minlength?: number
  maxlength?: number
  swatches?: string[]
  media?: "image" | "audio" | "video"
  accept?: string
  multiple?: boolean
  group?: string
  unit?: string
  steps?: number[]
  choices?: {value: string, label: string, description?: string}[]
  tree?: WidgetOptionTreeNode[]
  selector?: string
  excludeSelf?: boolean
  referenceMissing?: boolean
}

export type WidgetActionState = Omit<Availability, "readOnly"> & {
  name: string
  label: string
  description?: string
  group?: string
  buttonGroup?: string
  icon?: string
  intent?: "default" | "danger"
  confirm?: string
  type: "button" | "file"
  accept?: string
  multiple?: boolean
  busy?: boolean
  error?: string
}

export type UnknownRecord = Record<string, unknown>
export const isRecord = (value: unknown): value is UnknownRecord => !!value && typeof value === "object" && !Array.isArray(value)
const optionalNumber = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : undefined
const optionalString = (value: unknown) => typeof value === "string" ? value : undefined
const text = (value: unknown, locale: string) => typeof value === "string" || isRecord(value)
  ? localizedText(value, locale)
  : undefined

const titleCase = (name: string) => name
  .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
  .replaceAll(/[-_]+/g, " ")
  .replace(/^\w/, letter => letter.toUpperCase())

/** Omitted types are plain text. Unknown controls are skipped by the reader. */
export function widgetOptionType(type: unknown): WidgetOptionType {
  return widgetOptionTypes.includes(type as WidgetOptionType) ? type as WidgetOptionType : "text"
}

/** Lit's default attribute name for a property: its lowercased name. */
export function widgetOptionAttribute(name: string, declaration: UnknownRecord) {
  if(declaration.attribute === false) return null
  if(typeof declaration.attribute === "string") return declaration.attribute
  return name.toLowerCase()
}

/** Copies a value into plain JSON data, dropping anything that is not. */
export function widgetOptionValue(value: unknown, depth = 0): WidgetOptionValue {
  if(value === null || value === undefined || depth > 8) return null
  if(typeof value === "string" || typeof value === "boolean") return value
  if(typeof value === "number") return Number.isFinite(value) ? value : null
  if(Array.isArray(value)) return value.slice(0, 1000).map(item => widgetOptionValue(item, depth + 1))
  if(isRecord(value) && Object.getPrototypeOf(value) === Object.prototype || isRecord(value) && Object.getPrototypeOf(value) === null) {
    return Object.fromEntries(Object.entries(value).slice(0, 1000).map(([key, item]) => [key, widgetOptionValue(item, depth + 1)]))
  }
  return null
}

// Never turn an unsupported restriction (including a callback) into an enabled control.
const invalidFlag = (value: unknown) => value !== undefined && typeof value !== "boolean"
const availability = (decl: UnknownRecord, locale: string) => {
  const reason = text(decl.disabled, locale)
  const disabled = invalidFlag(decl.hidden) || invalidFlag(decl.readOnly)
    || decl.disabled !== undefined && decl.disabled !== false
  return {
    ...(optionalNumber(decl.order) !== undefined ? {order: decl.order as number} : {}),
    ...(decl.hidden === true ? {hidden: true} : {}),
    ...(disabled ? {disabled: reason || true} : {}),
  }
}

export function widgetOptionGroupState(name: string, declaration: unknown, locale: string): WidgetOptionGroupState {
  const decl = isRecord(declaration) ? declaration : {}
  return {name, label: text(decl.label, locale) ?? titleCase(name),
    ...(optionalNumber(decl.order) !== undefined ? {order: decl.order as number} : {}),
    ...(text(decl.description, locale) ? {description: text(decl.description, locale)} : {}),
    ...(typeof decl.open === "boolean" ? {open: decl.open} : {}),
  }
}

function optionTree(entries: unknown[], locale: string) {
  const values = new Set<string>()
  let remaining = 1000
  const visit = (entries: unknown[], depth = 0): WidgetOptionTreeNode[] => depth > 8 ? [] : entries.slice(0, Math.max(0, remaining)).flatMap((entry): WidgetOptionTreeNode[] => {
    if(remaining-- <= 0 || !isRecord(entry)) return []
    const label = text(entry.label, locale) ?? optionalString(entry.value) ?? "Group"
    const description = text(entry.description, locale)
    const common = {label, ...(description ? {description} : {})}
    if(Array.isArray(entry.children)) {
      const children = visit(entry.children, depth + 1)
      return children.length ? [{...common, children}] : []
    }
    if(typeof entry.value !== "string" || values.has(entry.value)) return []
    values.add(entry.value)
    return [{...common, value: entry.value}]
  })
  return visit(entries)
}

export function widgetTreeLeaves(nodes: WidgetOptionTreeNode[]): {value: string, label: string, description?: string}[] {
  return nodes.flatMap(node => node.children ? widgetTreeLeaves(node.children)
    : typeof node.value === "string" ? [{value: node.value, label: node.label, ...(node.description ? {description: node.description} : {})}] : [])
}

/** Normalizes one untrusted option declaration for the options panel. */
export function widgetOptionState(name: string, declaration: unknown, value: unknown, locale: string): WidgetOptionState {
  const decl = isRecord(declaration) ? declaration : {}
  const type = widgetOptionType(decl.type)
  const tree = type === "tree"
    ? optionTree(Array.isArray(decl.options) ? decl.options : [], locale) : undefined
  const choices = tree ? widgetTreeLeaves(tree) : Array.isArray(decl.options)
    ? decl.options.flatMap(choice => isRecord(choice) && typeof choice.value === "string" ? [{
        value: choice.value,
        label: text(choice.label, locale) ?? choice.value,
        ...(text(choice.description, locale) ? {description: text(choice.description, locale)} : {}),
      }] : [])
    : undefined
  const state: WidgetOptionState = {
    ...availability(decl, locale),
    name,
    type,
    label: text(decl.label, locale) ?? titleCase(name),
    attribute: widgetOptionAttribute(name, decl),
    value: widgetOptionValue(value),
    ...(isBooleanOption(type) && decl.attribute !== false && decl.inverted === true ? {inverted: true} : {}),
    description: text(decl.description, locale),
    placeholder: text(decl.placeholder, locale),
    min: isTemporalOption(type) ? optionalString(decl.min) : optionalNumber(decl.min),
    max: isTemporalOption(type) ? optionalString(decl.max) : optionalNumber(decl.max),
    step: optionalNumber(decl.step),
    pattern: optionalString(decl.pattern),
    minlength: optionalNumber(decl.minlength),
    maxlength: optionalNumber(decl.maxlength),
    swatches: Array.isArray(decl.swatches) ? decl.swatches.filter((swatch): swatch is string => typeof swatch === "string") : undefined,
    media: type === "media" && (decl.media === "image" || decl.media === "audio" || decl.media === "video") ? decl.media : undefined,
    accept: type === "media" ? optionalString(decl.accept) : undefined,
    multiple: type === "tree" || type === "select" && decl.multiple === true || undefined,
    choices,
    tree,
    selector: type === "reference" ? optionalString(decl.selector) : undefined,
    excludeSelf: type === "reference" && typeof decl.excludeSelf === "boolean" ? decl.excludeSelf : undefined,
    group: optionalString(decl.group),
    unit: optionalString(decl.unit),
    steps: isNumberOption(type) && Array.isArray(decl.steps)
      ? [...new Set(decl.steps.filter((step): step is number => optionalNumber(step) !== undefined))].sort((a, b) => a - b) : undefined,
    readOnly: decl.readOnly === true || undefined,
  }
  return Object.fromEntries(Object.entries(state).filter(([, item]) => item !== undefined)) as WidgetOptionState
}

export function widgetActionState(name: string, declaration: unknown, locale: string): WidgetActionState {
  const decl = isRecord(declaration) ? declaration : {}
  const description = text(decl.description, locale)
  const confirm = text(decl.confirm, locale)
  return {name, label: text(decl.label, locale) ?? titleCase(name), ...(description ? {description} : {}),
    ...availability(decl, locale),
    ...(typeof decl.group === "string" ? {group: decl.group} : {}),
    ...(typeof decl.buttonGroup === "string" ? {buttonGroup: decl.buttonGroup} : {}),
    ...(typeof decl.icon === "string" ? {icon: decl.icon} : {}),
    ...(decl.intent === "default" || decl.intent === "danger" ? {intent: decl.intent} : {}),
    ...(confirm?.trim() ? {confirm} : decl.confirm !== undefined ? {disabled: true} : {}),
    ...(decl.type === "file" ? {
      type: "file" as const,
      ...(typeof decl.accept === "string" ? {accept: decl.accept} : {}),
      ...(decl.multiple === true ? {multiple: true} : {}),
    } : {type: "button" as const}),
  }
}

/** Recheck after a confirmation, picker or asynchronous method yields control. */
export function widgetActionAvailable(action: WidgetActionState, current: WidgetActionState) {
  return !current.hidden && !current.disabled && current.name === action.name && current.type === action.type
    && current.confirm === action.confirm && current.accept === action.accept && current.multiple === action.multiple
}

/** The attribute value Lit's default converters read back as `value`, or
 * null to remove the attribute. */
export function widgetOptionAttributeValue(type: WidgetOptionType, value: WidgetOptionValue, multiple = false, inverted = false) {
  if(isBooleanOption(type)) return value === !inverted ? "" : null
  if(value === null || value === "") return null
  if(type === "object" || type === "array" || type === "tree" || type === "select" && multiple) return JSON.stringify(value)
  return String(value)
}

/** A field or getter on the instance is the only source of drawer declarations. */
export function widgetDeclarations(widget: Element): UnknownRecord {
  try {
    const options = (widget as Element & {options?: unknown}).options
    return isRecord(options) ? options : {}
  }
  catch { return {} }
}

/** Read one snapshot. The editor routes grants to the permissions toolbox and
 * keeps method calls separate from attribute writes, even for nested controls. */
export function widgetControls(widget: Element) {
  const blank = (): UnknownRecord => Object.create(null)
  const fields = blank(), buttons = blank(), permissions = blank(), groups = blank()
  const seen = new Set<string>()
  let order = 0
  function add(name: string, raw: unknown, group?: string) {
    if(!name || !isRecord(raw) || "controls" in raw) return
    // A name targets a single property or method. Never route an ambiguous
    // declaration to a different operation on a subsequent read.
    if(seen.has(name)) {
      delete fields[name]
      delete buttons[name]
      delete permissions[name]
      return
    }
    seen.add(name)
    if(raw.permission === true) {
      if(!isBooleanOption(raw.type) || raw.inverted) return
      const declaration = widgetOptionDeclaration(widget, name, raw)
      if(isRecord(declaration) && declaration.attribute !== false) permissions[name] = declaration
      return
    }
    const button = raw.type === "button" || raw.type === "file"
    if(!button && raw.type !== undefined && !widgetOptionTypes.includes(raw.type as WidgetOptionType)) return
    const target = button ? buttons : fields
    target[name] = {...raw, group, order: order++}
  }
  try {
    for(const [name, raw] of Object.entries(widgetDeclarations(widget))) {
      if(isRecord(raw) && "controls" in raw) {
        if(!name || !isRecord(raw.controls) || raw.type !== undefined) continue
        groups[name] = {open: raw.open, label: raw.label, description: raw.description, order: order++}
        for(const [key, entry] of Object.entries(raw.controls)) add(key, entry, name)
      }
      else add(name, raw)
    }
    return {fields, buttons, permissions, groups}
  }
  catch { return {fields: blank(), buttons: blank(), permissions: blank(), groups: blank()} }
}

export function widgetOptionDeclaration(widget: Element, name: string, declaration: unknown) {
  if(!isRecord(declaration) || typeof declaration.attribute === "string" || declaration.attribute === false) return declaration
  let properties: unknown
  try { properties = (widget.constructor as unknown as UnknownRecord).elementProperties }
  catch { return declaration }
  const property = properties instanceof Map ? properties.get(name) : undefined
  if(!isRecord(property)) return declaration
  if(typeof property.attribute === "string" || property.attribute === false) return {...declaration, attribute: property.attribute}
  return property.state === true ? {...declaration, attribute: false} : declaration
}

function currentOptionValue(widget: Element, option: WidgetOptionState) {
  if(option.inverted && option.attribute !== null) return !widget.hasAttribute(option.attribute)
  try {
    const value = (widget as unknown as UnknownRecord)[option.name]
    if(value !== undefined || option.attribute === null) return widgetOptionValue(value)
    const raw = widget.getAttribute(option.attribute)
    if(isBooleanOption(option.type)) return raw !== null
    if(raw === null) return null
    if(isNumberOption(option.type)) return widgetOptionValue(Number(raw))
    if(option.type === "object" || option.type === "array" || option.multiple) return widgetOptionValue(JSON.parse(raw))
    return raw
  }
  catch { return null } // A throwing getter or malformed attribute leaves the field empty.
}

export function readWidgetOption(widget: Element, name: string, raw: unknown, locale: string) {
  const declaration = widgetOptionDeclaration(widget, name, raw)
  const option = widgetOptionState(name, declaration, null, locale)
  option.value = currentOptionValue(widget, option)
  return option
}

export function validWidgetNumber(option: WidgetOptionState, value: unknown): value is number {
  if(typeof value !== "number" || !Number.isFinite(value)) return false
  const continuousRange = option.type === "range" && !option.steps?.length
  const min = typeof option.min === "number" ? option.min : continuousRange || option.type === "duration" ? 0 : undefined
  const max = typeof option.max === "number" ? option.max : continuousRange ? 100 : undefined
  if(min !== undefined && value < min || max !== undefined && value > max) return false
  if(option.steps?.length) return option.steps.includes(value)
  const step = option.step ?? (continuousRange ? 1 : 0)
  const increments = step > 0 ? (value - (min ?? 0)) / step : 0
  return Math.abs(increments - Math.round(increments)) < 1e-7
}

export function validWidgetOptionValue(option: WidgetOptionState, value: WidgetOptionValue, widget: Element): boolean {
  if(value === null || value === "") return true
  if(isBooleanOption(option.type)) return typeof value === "boolean"
  if(isNumberOption(option.type)) return validWidgetNumber(option, value)
  if(option.type === "reference") return typeof value === "string" && Boolean(option.choices?.some(choice => choice.value === value))
  if(["select", "tree", "radio", "segmented"].includes(option.type)) {
    const retained = option.type === "tree" ? currentOptionValue(widget, option) : null
    const valid = (item: unknown) => typeof item === "string" && (option.type === "tree"
      ? Boolean(option.choices?.some(choice => choice.value === item)) || Array.isArray(retained) && retained.includes(item)
      : !option.choices?.length || option.choices.some(choice => choice.value === item))
    return option.multiple ? Array.isArray(value) && value.every(valid) : valid(value)
  }
  if(option.type === "array") return Array.isArray(value)
  if(option.type === "object") return isRecord(value)
  if(typeof value !== "string" || option.minlength !== undefined && value.length < option.minlength
    || option.maxlength !== undefined && value.length > option.maxlength) return false
  // Direct editor commands bypass input events. Reuse native parsing and
  // constraints, including date/time bounds and HTML pattern semantics.
  if(isTemporalOption(option.type) || option.type === "email" || option.type === "url" || option.pattern) {
    const input = widget.ownerDocument.createElement("input")
    input.type = option.type
    if(option.pattern) input.pattern = option.pattern
    if(option.min !== undefined) input.min = String(option.min)
    if(option.max !== undefined) input.max = String(option.max)
    if(option.step !== undefined) input.step = String(option.step)
    input.value = value
    return !!input.value && input.checkValidity()
  }
  return true
}

/** Project candidates from the current scope without assigning authored IDs. */
export function widgetReferenceOption(widget: Element, option: WidgetOptionState, root: ParentNode, isWidget: (element: Element) => boolean, identityRoot = root) {
  if(option.type !== "reference") return option
  const ids = new Map<string, number>()
  identityRoot.querySelectorAll("[id]").forEach(element => {
    if(element.id) ids.set(element.id, (ids.get(element.id) ?? 0) + 1)
  })
  try {
    const choices = Array.from(root.querySelectorAll(option.selector ?? "*")).flatMap(element => {
      if(!isWidget(element) || !element.id || ids.get(element.id) !== 1 || option.excludeSelf !== false && element === widget) return []
      const title = element.getAttribute("aria-label") || element.getAttribute("title") || element.localName
      return [{value: element.id, label: `${title} #${element.id}`}]
    })
    return {...option, choices, ...(typeof option.value === "string" && option.value && !choices.some(choice => choice.value === option.value)
      ? {referenceMissing: true} : {})}
  }
  catch {
    return {...option, choices: [], disabled: "Invalid reference selector"}
  }
}

export function widgetActionRows(actions: WidgetActionState[]) {
  const rows: WidgetActionState[][] = []
  for(const action of actions) {
    const row = rows.at(-1)
    if(action.buttonGroup && row?.[0].buttonGroup === action.buttonGroup) row.push(action)
    else rows.push([action])
  }
  return rows
}

export function widgetMethod(widget: Element, declaration: unknown) {
  try {
    const method = typeof declaration === "string" ? (widget as unknown as UnknownRecord)[declaration] : declaration
    return typeof method === "function" ? method : undefined
  }
  catch { return undefined }
}
