import type {StructuralEditing} from "./structural-editing"
import type {LayoutViewportContext, LayoutViewport} from "./layout-viewport"
import {validateGroupingRules, type WidgetGroupingRules} from "./widget-grouping.js"
import {isNumberOption, isTemporalOption, isRecord, widgetOptionTypes, type UnknownRecord, type WidgetOptionType, type WidgetOptionState, type WidgetOptionGroupState, type WidgetActionState} from "@webwriter/lit/widget-options"
export * from "@webwriter/lit/widget-options"

export interface LayoutWidget extends HTMLElement {
  readonly layoutController?: LayoutController
}

/** Live capabilities of a block or full-page layout widget. */
export interface LayoutController {
  /** The host itself or a direct light DOM child widget, or null for flow editing. */
  readonly surface?: HTMLElement | null
  readonly surfaceOptions?: SurfaceOptions | null
  readonly state?: WidgetLayoutState | null
  readonly structuralEditing?: StructuralEditing | null
  mountViewport?(context: LayoutViewportContext): LayoutViewport | null
}

export type SurfaceOptions = {
  readonly emptyHint?: string | null
  readonly grid?: {readonly spacing: number, readonly visible: "always" | "drag" | "never"}
  readonly removeEmptyText?: boolean
  readonly resizeHeight?: boolean
}

export type WidgetLayoutState = {
  readonly variant?: string
  /** Optional initial flow page. It must be an empty direct child widget. */
  readonly defaultChild?: HTMLElement
  readonly defaultAttributes?: readonly string[]
  readonly surfaceDefaultAttributes?: readonly string[]
}

export function isWidgetLayoutState(value: unknown): value is WidgetLayoutState {
  return isRecord(value) && (value.variant === undefined || typeof value.variant === "string" && value.variant.trim().length > 0)
    && (value.defaultChild === undefined || value.defaultChild instanceof HTMLElement)
    && [value.defaultAttributes, value.surfaceDefaultAttributes].every(list =>
      list === undefined || Array.isArray(list) && list.every(name => typeof name === "string"))
}

/** Options and actions of the widget at the selection. */
export type WidgetOptionsState = {
  /** BODY-relative child-node path of the widget. */
  path: number[]
  localName: string
  options: WidgetOptionState[]
  actions: WidgetActionState[]
  groups?: WidgetOptionGroupState[]
  data?: {type: "application/json", value: string}
  sharing?: {widgetId: string, mode: "individual" | "all" | "group", grouping: WidgetGroupingRules | null, error?: string}
}

export type WidgetPermissionState = Pick<WidgetOptionState, "name" | "label" | "description" | "disabled" | "readOnly"> & {
  value: boolean
}

export const isOptionDisabledValue = (value: unknown) =>
  value === undefined || typeof value === "boolean" || typeof value === "string" && value.length > 0

const isOptionValue = (value: unknown, depth = 0): boolean => {
  if(value === null || ["string", "boolean"].includes(typeof value)) return true
  if(typeof value === "number") return Number.isFinite(value)
  if(depth > 8) return false
  if(Array.isArray(value)) return value.every(item => isOptionValue(item, depth + 1))
  return isRecord(value) && Object.values(value).every(item => isOptionValue(item, depth + 1))
}

function isOptionTree(value: unknown, depth = 0, budget = {remaining: 1000}): boolean {
  return depth <= 8 && Array.isArray(value) && value.every(node => {
    if(--budget.remaining < 0 || !isRecord(node) || typeof node.label !== "string"
      || node.description !== undefined && typeof node.description !== "string") return false
    return node.children !== undefined ? node.value === undefined && isOptionTree(node.children, depth + 1, budget)
      : typeof node.value === "string"
  })
}

export function isWidgetOptionsState(value: unknown): value is WidgetOptionsState {
  if(!isRecord(value)) return false
  if(value.data !== undefined && (!isRecord(value.data)
    || value.data.type !== "application/json"
    || typeof value.data.value !== "string")) return false
  if(value.sharing !== undefined) {
    const sharing = value.sharing
    if(!isRecord(sharing) || typeof sharing.widgetId !== "string"
      || !["individual", "all", "group"].includes(sharing.mode as string)
      || sharing.error !== undefined && typeof sharing.error !== "string") return false
    try { if(sharing.grouping !== null) validateGroupingRules(sharing.grouping) }
    catch { return false }
  }
  const strings = (record: UnknownRecord, keys: string[]) => keys.every(key => record[key] === undefined || typeof record[key] === "string")
  const booleans = (record: UnknownRecord, keys: string[]) => keys.every(key => record[key] === undefined || typeof record[key] === "boolean")
  const ordered = (record: UnknownRecord) => record.order === undefined || Number.isSafeInteger(record.order) && (record.order as number) >= 0
  const available = (record: UnknownRecord) => ordered(record) && strings(record, ["group"]) && booleans(record, ["hidden"])
    && isOptionDisabledValue(record.disabled)
  return (value.groups === undefined || Array.isArray(value.groups) && value.groups.every(group => isRecord(group)
      && typeof group.name === "string" && typeof group.label === "string" && strings(group, ["description"])
      && ordered(group) && booleans(group, ["open"])))
    && Array.isArray(value.path) && value.path.every(index => Number.isInteger(index) && index >= 0)
    && typeof value.localName === "string"
    && Array.isArray(value.options) && value.options.every(option => isRecord(option)
      && typeof option.name === "string" && typeof option.label === "string"
      && widgetOptionTypes.includes(option.type as WidgetOptionType)
      && (option.attribute === null || typeof option.attribute === "string")
      && isOptionValue(option.value)
      && available(option) && booleans(option, ["readOnly", "excludeSelf", "referenceMissing", "inverted"]) && strings(option, ["unit", "selector"])
      && (option.tree === undefined || option.type === "tree" && option.multiple === true && isOptionTree(option.tree))
      && (option.steps === undefined || isNumberOption(option.type) && Array.isArray(option.steps)
        && option.steps.every(step => typeof step === "number" && Number.isFinite(step)))
      && ["description", "placeholder", "pattern"].every(key => option[key] === undefined || typeof option[key] === "string")
      && ["min", "max"].every(key => option[key] === undefined || (isTemporalOption(option.type)
        ? typeof option[key] === "string" : typeof option[key] === "number" && Number.isFinite(option[key])))
      && ["step", "minlength", "maxlength"].every(key => option[key] === undefined
        || typeof option[key] === "number" && Number.isFinite(option[key]))
      && ["multiple"].every(key => option[key] === undefined || typeof option[key] === "boolean")
      && (option.media === undefined || option.media === "image" || option.media === "audio" || option.media === "video")
      && (option.accept === undefined || typeof option.accept === "string")
      && (option.swatches === undefined || Array.isArray(option.swatches) && option.swatches.every(swatch => typeof swatch === "string"))
      && (option.choices === undefined || Array.isArray(option.choices) && option.choices.every(choice => isRecord(choice)
        && typeof choice.value === "string" && typeof choice.label === "string" && strings(choice, ["description"]))))
    && Array.isArray(value.actions) && value.actions.every(action => isRecord(action)
      && typeof action.name === "string" && typeof action.label === "string" && available(action)
      && strings(action, ["buttonGroup", "icon", "confirm", "error"]) && booleans(action, ["busy"])
      && (action.type === "button" ? action.accept === undefined && action.multiple === undefined
        : action.type === "file" && strings(action, ["accept"]) && booleans(action, ["multiple"]))
      && (action.intent === undefined || action.intent === "default" || action.intent === "danger")
      && (action.description === undefined || typeof action.description === "string"))
}

export const defaultMediaAccept = (media?: "image" | "audio" | "video") =>
  media === "image" || media === "audio" || media === "video" ? `${media}/*` : "image/*,audio/*,video/*"

function rasterizeSvgDataUrl(dataUrl: string): Promise<string | null> {
  return new Promise(resolve => {
    const img = new Image()
    img.onload = () => {
      const width = img.naturalWidth || 800
      const height = img.naturalHeight || 600
      const canvas = document.createElement("canvas")
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext("2d")
      if(!ctx) { resolve(null); return }
      ctx.drawImage(img, 0, 0, width, height)
      try { resolve(canvas.toDataURL("image/png")) }
      catch { resolve(null) }
    }
    img.onerror = () => resolve(null)
    img.src = dataUrl
  })
}

export function readMediaFileAsDataUrl(file: File): Promise<string | null> {
  return new Promise(resolve => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : null
      if(!result) { resolve(null); return }
      if(result.startsWith("data:image/svg+xml")) {
        void rasterizeSvgDataUrl(result).then(resolve)
        return
      }
      resolve(result)
    }
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(file)
  })
}
