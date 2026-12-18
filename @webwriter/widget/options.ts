export type LocalizedText = string | Record<string, string>

export interface OptionAvailability {
  hidden?: boolean
  /** A localized explanation also disables the control. */
  disabled?: boolean | LocalizedText
}

export interface OptionGroupDeclaration {
  label?: LocalizedText
  description?: LocalizedText
  /** Initial disclosure state. Omit for a permanently visible group. */
  open?: boolean
  controls: Record<string, OptionDeclaration>
}

/** Keys of controls are property names or method names, unique across the widget. */
export type Options = Record<string, OptionDeclaration | OptionGroupDeclaration>

interface BaseOptionDeclaration<T extends string> extends OptionAvailability {
  attribute?: string | false
  readOnly?: boolean
  unit?: string
  type: T
  label?: LocalizedText
  placeholder?: LocalizedText
  description?: LocalizedText
}

export interface BooleanOptionDeclaration extends BaseOptionDeclaration<"checkbox" | "switch"> {
  /** Show a positive, attribute-backed grant in the Edit toolbox. */
  permission?: boolean
  /** An attribute-backed option is true when its negative attribute is absent. */
  inverted?: boolean
}

interface InputOptionDeclaration<T extends string> extends BaseOptionDeclaration<T> {
  pattern?: string
  minlength?: number
  maxlength?: number
}

export type StringOptionDeclaration = Omit<InputOptionDeclaration<"text">, "type"> & {
  /** Plain text is the default control. */
  type?: "text" | "textarea" | "language"
}

export interface NumberOptionDeclaration extends BaseOptionDeclaration<"number" | "range" | "duration"> {
  steps?: readonly number[]
  min?: number
  max?: number
  step?: number
}

interface TemporalOption<T extends string> extends BaseOptionDeclaration<T> {
  min?: string
  max?: string
  step?: number
}
export type DateOptionDeclaration = TemporalOption<"date">
export type DatetimeLocalOptionDeclaration = TemporalOption<"datetime-local">
export type EmailOptionDeclaration = InputOptionDeclaration<"email">
export type PasswordOptionDeclaration = InputOptionDeclaration<"password">
export type TelOptionDeclaration = InputOptionDeclaration<"tel">
export type TimeOptionDeclaration = TemporalOption<"time">
export type UrlOptionDeclaration = InputOptionDeclaration<"url">
export type ObjectOptionDeclaration = BaseOptionDeclaration<"object" | "array">

export type MediaOptionKind = "image" | "audio" | "video"

export interface MediaOptionDeclaration extends BaseOptionDeclaration<"media"> {
  media?: MediaOptionKind
  accept?: string
}

export type RequestMediaDetail = {
  media?: MediaOptionKind
  accept?: string
  resolve: (value: string | null) => void
}

/** Asks an enclosing WebWriter editor to pick or supply a media URL for a widget. */
export function requestMedia(host: Element, options?: {media?: MediaOptionKind, accept?: string}): Promise<string | null> {
  return new Promise(resolve => {
    let settled = false
    const finish = (value: string | null) => {
      if(settled) return
      settled = true
      resolve(value)
    }
    const event = new CustomEvent<RequestMediaDetail>("ww-request-media", {
      bubbles: true,
      composed: true,
      cancelable: true,
      detail: {
        media: options?.media,
        accept: options?.accept,
        resolve: finish,
      },
    })
    host.dispatchEvent(event)
    if(!event.defaultPrevented) finish(null)
  })
}

export interface ColorOptionDeclaration extends BaseOptionDeclaration<"color"> {
  swatches?: readonly string[]
}

export type SelectOptionChoice = {
  value: string
  label?: LocalizedText
  description?: LocalizedText
  children?: never
} | {
  label?: LocalizedText
  children: readonly SelectOptionChoice[]
  value?: never
}

export interface ReferenceOptionDeclaration extends BaseOptionDeclaration<"reference"> {
  selector?: string
  excludeSelf?: boolean
}

export type SelectOptionDeclaration = BaseOptionDeclaration<"select" | "radio" | "segmented" | "tree"> & {
  options?: readonly SelectOptionChoice[]
} & ({type: "select", multiple?: boolean} | {type: "radio" | "segmented" | "tree"})

export type OptionDeclaration =
| BooleanOptionDeclaration
| StringOptionDeclaration
| NumberOptionDeclaration
| DateOptionDeclaration
| DatetimeLocalOptionDeclaration
| EmailOptionDeclaration
| PasswordOptionDeclaration
| TelOptionDeclaration
| TimeOptionDeclaration
| UrlOptionDeclaration
| ObjectOptionDeclaration
| ColorOptionDeclaration
| MediaOptionDeclaration
| SelectOptionDeclaration
| ReferenceOptionDeclaration
| ActionDeclaration

/** Set `inText` to allow this shortcut while typing in a text field. */
export type ShortcutKey = string | {readonly key: string, readonly inText?: boolean}

export interface ActionDeclaration extends OptionAvailability {
  type: "button" | "file"
  /** File controls pass a transient File[] to the method, even for one file. */
  accept?: string
  multiple?: boolean
  /** Joins adjacent visible actions with the same ID within an option group. */
  buttonGroup?: string
  icon?: string
  intent?: "default" | "danger"
  confirm?: LocalizedText
  label?: LocalizedText
  description?: LocalizedText
  /** Optional key bindings for the shortcuts module. */
  shortcut?: ShortcutKey | readonly ShortcutKey[]
  /** Permission required to run the shortcut. */
  can?: string
}

// ── Conversions ────────────────────────────────────────────────────────────

/** Synchronous conversions between a widget and native HTML elements. */
export type ElementImportHandler<Widget = any> = (this: Widget, fragment: DocumentFragment) => void | boolean
export type ElementExportHandler<Widget = any> = (this: Widget) => Element | DocumentFragment | null

/** Synchronous conversions declared once per native HTML tag on the class. */
export type Conversions<Widget = any> = Partial<Record<keyof HTMLElementTagNameMap, {
  from?: string | ElementImportHandler<Widget>
  to?: string | ElementExportHandler<Widget>
}>>
