import {authoredClassValue} from "./editor-artifacts"
export const primaryMarkNames = [
  "b",
  "i",
  "u",
  "s",
  "a",
  "sup",
  "sub",
  "small",
  "code",
  "q",
  "kbd",
  "abbr",
] as const

export const secondaryMarkNames = [
  "mark",
  "bdi",
  "bdo",
  "cite",
  "data",
  "del",
  "ins",
  "dfn",
  "ruby",
  "samp",
  "time",
  "var",
  "span",
] as const

export type PrimaryMarkName = typeof primaryMarkNames[number]
export type SecondaryMarkName = typeof secondaryMarkNames[number]
export type MarkName = PrimaryMarkName | SecondaryMarkName

export const textStyleMarks = ["b", "i", "u", "s"] as const
export type TextStyleMark = typeof textStyleMarks[number]
export const textStyleMarkRules = {
  b: {property: "font-weight", value: "bold"},
  i: {property: "font-style", value: "italic"},
  u: {property: "text-decoration-line", value: "underline"},
  s: {property: "text-decoration-line", value: "line-through"},
} as const

const decorationLines = new Set(["underline", "line-through", "overline", "blink"])

function decorationLinesIn(value: string) {
  return value.trim().toLowerCase().split(/\s+/).filter(line => decorationLines.has(line))
}

export function decorationLineFromShorthand(value: string) {
  return decorationLinesIn(value).join(" ") || (value.toLowerCase().split(/\s+/).includes("none") ? "none" : "")
}

export function hasTextStyleMark(value: string, mark: TextStyleMark) {
  const normalized = value.trim().toLowerCase()
  if(mark === "b") return normalized === "bold" || Number.parseFloat(normalized) >= 600
  if(mark === "i") return /^(italic|oblique)(\s|$)/.test(normalized)
  return decorationLinesIn(normalized).includes(textStyleMarkRules[mark].value)
}

export function textStyleMarkValue(value: string, mark: TextStyleMark, enabled: boolean) {
  if(hasTextStyleMark(value, mark) === enabled) return value
  const rule = textStyleMarkRules[mark]
  if(mark === "b" || mark === "i") return enabled ? rule.value : "normal"
  const lines = new Set(decorationLinesIn(value))
  if(enabled) lines.add(rule.value)
  else lines.delete(rule.value)
  return [...lines].join(" ") || "none"
}

export type RubyComponentState = {
  /** Child-node index inside the live ruby element, used as a stale-state guard. */
  index: number
  text: string
  /** Editing the text will intentionally replace authored inline markup. */
  hasMarkup: boolean
}

export type RubyState = {
  /** Whether the current selection resolves to one live ruby element. */
  active: boolean
  /** Whether the current non-collapsed selection can become a new ruby base. */
  canCreate: boolean
  /** Plain-text preview of the base content. */
  base: string
  /** Direct rt children, preserving their authored order and structure. */
  annotations: RubyComponentState[]
  /** Direct rp children, preserving custom fallback text until explicitly edited. */
  fallbacks: RubyComponentState[]
}

export const emptyRubyState: RubyState = {
  active: false,
  canCreate: false,
  base: "",
  annotations: [],
  fallbacks: [],
}

export function isRubyState(value: unknown): value is RubyState {
  if(!value || typeof value !== "object" || Array.isArray(value)) return false
  const state = value as Partial<RubyState>
  const componentsValid = (components: unknown): components is RubyComponentState[] => Array.isArray(components)
    && components.every(component => !!component
      && typeof component === "object"
      && Number.isInteger((component as RubyComponentState).index)
      && (component as RubyComponentState).index >= 0
      && typeof (component as RubyComponentState).text === "string"
      && typeof (component as RubyComponentState).hasMarkup === "boolean")
  const valid = typeof state.active === "boolean"
    && typeof state.canCreate === "boolean"
    && typeof state.base === "string"
    && componentsValid(state.annotations)
    && componentsValid(state.fallbacks)
  if(!valid) return false
  const indexes = [...state.annotations!, ...state.fallbacks!].map(component => component.index)
  return new Set(indexes).size === indexes.length
}

export const styleMarkNames = [
  "font-family",
  "font-size",
  "color",
  "background-color",
] as const

export type StyleMarkName = typeof styleMarkNames[number]
export type StyleMarkValues = Partial<Record<StyleMarkName, string>>

export type WidgetMarkName = MarkName | StyleMarkName
export const widgetMarkNames: readonly WidgetMarkName[] = [...primaryMarkNames, ...secondaryMarkNames, ...styleMarkNames]
  .filter(name => !["abbr", "time", "data", "bdo", "ruby", "span"].includes(name))

export function isWidgetMarkName(value: unknown): value is WidgetMarkName {
  return widgetMarkNames.some(name => name === value)
}

export type StyleMarkOption = {
  label: string
  value: string
}

export const fontFamilyOptions: readonly StyleMarkOption[] = [
  {label: "Default font", value: ""},
  {label: "Arial", value: "Arial, sans-serif"},
  {label: "Verdana", value: "Verdana, sans-serif"},
  {label: "Tahoma", value: "Tahoma, sans-serif"},
  {label: "Trebuchet MS", value: '"Trebuchet MS", sans-serif'},
  {label: "Times New Rom.", value: '"Times New Roman", serif'},
  {label: "Georgia", value: "Georgia, serif"},
  {label: "Courier New", value: '"Courier New", monospace'},
] as const

export const fontSizeOptions: readonly StyleMarkOption[] = [
  {label: "Default", value: ""},
  ...[8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 72]
    .map(size => ({label: `${size} px`, value: `${size}px`})),
] as const

export const textColorOptions: readonly StyleMarkOption[] = [
  {label: "Default text color", value: ""},
  {label: "Black", value: "#000000"},
  {label: "Dark gray", value: "#4b5563"},
  {label: "Red", value: "#dc2626"},
  {label: "Orange", value: "#ea580c"},
  {label: "Gold", value: "#ca8a04"},
  {label: "Green", value: "#16a34a"},
  {label: "Blue", value: "#2563eb"},
  {label: "Purple", value: "#9333ea"},
  {label: "White", value: "#ffffff"},
] as const

export const backgroundColorOptions: readonly StyleMarkOption[] = [
  {label: "No background color", value: ""},
  {label: "Yellow", value: "#fef08a"},
  {label: "Orange", value: "#fed7aa"},
  {label: "Red", value: "#fecaca"},
  {label: "Green", value: "#bbf7d0"},
  {label: "Blue", value: "#bfdbfe"},
  {label: "Purple", value: "#e9d5ff"},
  {label: "Gray", value: "#e5e7eb"},
  {label: "Black", value: "#000000"},
] as const

const styleMarkNameSet = new Set<string>(styleMarkNames)

export function isStyleMarkName(name: string): name is StyleMarkName {
  return styleMarkNameSet.has(name)
}

export type MarkOption = {
  name: MarkName
  label: string
  icon: string
  shortcutKey?: string
}

export type MergedMarkGroup = {
  primary: MarkName
  alternatives: readonly MarkName[]
  members: readonly MarkName[]
}

/** Marks with a dedicated button in the fixed marks drawer row. */
export const primaryDrawerMarkNames = [
  "b",
  "i",
  "u",
] as const satisfies readonly MarkName[]

export const moreDrawerMarkNames = [
  "s",
  "sup",
  "sub",
  "code",
  "kbd",
] as const satisfies readonly MarkName[]

/** Marks handled by the generic mark group, including preserved authored marks. */
export const advancedMarkNames = [
  "sup",
  "sub",
  "small",
  "code",
  "kbd",
  "q",
  "abbr",
  "mark",
  "bdi",
  "bdo",
  "cite",
  "data",
  "dfn",
  "ruby",
  "samp",
  "time",
  "var",
  "del",
  "ins",
] as const satisfies readonly MarkName[]

/** Marks omitted from More and unwrapped when importing external content. */
export const excludedMarkNames: readonly MarkName[] = [
  "span", "small", "abbr", "mark", "bdi", "bdo", "cite", "data", "dfn",
  "ruby", "samp", "time", "var", "del", "ins",
]

/** Strip only imported HTML marks; widget and foreign-namespace subtrees stay atomic. */
export function stripExcludedMarks(root: ParentNode) {
  Array.from(root.children).forEach(element => {
    if(element.namespaceURI !== "http://www.w3.org/1999/xhtml"
      || element.localName.includes("-") || element.hasAttribute("is")) return
    // Ruby annotations and fallbacks do not belong to the base text.
    if(["rt", "rp", "rtc"].includes(element.localName)) {
      element.remove()
      return
    }
    if(element.localName === "template") stripExcludedMarks((element as HTMLTemplateElement).content)
    stripExcludedMarks(element)
    if(excludedMarkNames.includes(element.localName as MarkName) || element.localName === "rb") {
      element.replaceWith(...Array.from(element.childNodes))
    }
  })
}

const mergedMarkGroupDefinitions = [
  {primary: "span", alternatives: advancedMarkNames},
] as const satisfies readonly {
  primary: MarkName
  alternatives: readonly MarkName[]
}[]

/** Mark controls which share one primary drawer button but retain their exact HTML tags. */
export const mergedMarkGroups: readonly MergedMarkGroup[] = mergedMarkGroupDefinitions.map(group => ({
  ...group,
  members: [group.primary, ...group.alternatives],
}))

export function mergedMarkGroupFor(mark: MarkName) {
  return mergedMarkGroups.find(group => group.members.includes(mark))
}

export type MarkAttributeOption = {
  name: string
  label: string
  placeholder: string
  inputType?: "text" | "url"
  options?: readonly StyleMarkOption[]
}

/** Curated attributes exposed as mark details. */
export const markAttributeOptions: Partial<Record<MarkName, readonly MarkAttributeOption[]>> = {
  a: [
    {name: "href", label: "Link", placeholder: "https://… or #ref-…"},
    {name: "data-reference", label: "Reference", placeholder: "CSL-JSON"},
    {name: "data-reference-locator", label: "Page / location", placeholder: "42"},
    {name: "target", label: "Target", placeholder: "_blank"},
    {name: "download", label: "Download", placeholder: "Filename"},
    {name: "ping", label: "Ping", placeholder: "URLs"},
    {name: "rel", label: "Relationship", placeholder: "noopener"},
    {name: "hreflang", label: "Language", placeholder: "en"},
    {name: "type", label: "Media type", placeholder: "text/html"},
    {name: "referrerpolicy", label: "Referrer policy", placeholder: "Policy"},
  ],
  abbr: [{name: "title", label: "Title", placeholder: "Expanded abbreviation"}],
  q: [{name: "cite", label: "Source", placeholder: "https://…", inputType: "url"}],
  bdo: [{
    name: "dir",
    label: "Direction",
    placeholder: "Direction",
    options: [
      {label: "Choose direction", value: ""},
      {label: "Left to right", value: "ltr"},
      {label: "Right to left", value: "rtl"},
    ],
  }],
  data: [{name: "value", label: "Value", placeholder: "Value"}],
  time: [{name: "datetime", label: "Date/time", placeholder: "YYYY-MM-DD"}],
  ins: [
    {name: "cite", label: "Source", placeholder: "https://…", inputType: "url"},
    {name: "datetime", label: "Date/time", placeholder: "YYYY-MM-DD"},
  ],
  del: [
    {name: "cite", label: "Source", placeholder: "https://…", inputType: "url"},
    {name: "datetime", label: "Date/time", placeholder: "YYYY-MM-DD"},
  ],
}

export const markAttributeNames = [...new Set(
  Object.values(markAttributeOptions).flatMap(options => options?.map(option => option.name) ?? []),
)]

export type MarkAttributeValues = Partial<Record<MarkName, Record<string, string>>>

export function markAttributeOptionsFor(mark: MarkName) {
  return markAttributeOptions[mark] ?? []
}

export function markHasAttributes(mark: MarkName) {
  return markAttributeOptionsFor(mark).length > 0
}

export function isMarkAttributeName(mark: MarkName, attribute: string) {
  return markAttributeOptionsFor(mark).some(option => option.name === attribute)
}

export const primaryMarkOptions: readonly MarkOption[] = [
  {name: "b", label: "Bold", icon: "MarkBold", shortcutKey: "b"},
  {name: "i", label: "Italic", icon: "MarkItalic", shortcutKey: "i"},
  {name: "u", label: "Underline", icon: "MarkUnderline", shortcutKey: "u"},
  {name: "s", label: "Strikethrough", icon: "MarkStrikethrough", shortcutKey: "s"},
  {name: "a", label: "Link", icon: "MarkLink", shortcutKey: "k"},
  {name: "sup", label: "Superscript", icon: "MarkSuperscript", shortcutKey: "o"},
  {name: "sub", label: "Subscript", icon: "MarkSubscript", shortcutKey: "l"},
  {name: "small", label: "Side Comment", icon: "MarkSmall", shortcutKey: "m"},
  {name: "code", label: "Code", icon: "MarkCode", shortcutKey: "c"},
  {name: "kbd", label: "Shortcut", icon: "MarkKeyboard", shortcutKey: "p"},
  {name: "abbr", label: "Abbreviation", icon: "MarkAbbreviation", shortcutKey: "a"},
] as const

/** Word/platform-standard primary-modifier shortcuts. Other mark shortcuts
 * retain the editor's legacy Alt/Option+Shift mapping. */
export const standardMarkShortcutNames = ["b", "i", "u", "a"] as const satisfies readonly MarkName[]

export function hasStandardMarkShortcut(option: MarkOption) {
  return standardMarkShortcutNames.includes(option.name as typeof standardMarkShortcutNames[number])
}

export const secondaryMarkOptions: readonly MarkOption[] = [
  {name: "mark", label: "Semantic Highlight", icon: "Highlight"},
  {name: "bdi", label: "Bidirectional Isolate", icon: "MarkBdi"},
  {name: "bdo", label: "Bidirectional Override", icon: "MarkBdo"},
  {name: "cite", label: "Citation Source", icon: "MarkCite"},
  {name: "data", label: "Data Annotation", icon: "MarkData"},
  {name: "del", label: "Deletion", icon: "MarkDeletion"},
  {name: "ins", label: "Insertion", icon: "MarkInsertion"},
  {name: "dfn", label: "Defined Term", icon: "MarkDefinition"},
  {name: "ruby", label: "Ruby Annotation", icon: "MarkRuby"},
  {name: "samp", label: "Sample Output", icon: "MarkSample"},
  {name: "time", label: "Date/Time Annotation", icon: "MarkTime"},
  {name: "var", label: "Variable", icon: "MarkVariable"},
  {name: "span", label: "Span", icon: "MarkSpan"},
] as const

export const markOptions = [...primaryMarkOptions, ...secondaryMarkOptions] as const
export const markNames = [...primaryMarkNames, ...secondaryMarkNames] as const

const markNameSet = new Set<string>(markNames)
const htmlNamespace = "http://www.w3.org/1999/xhtml"

/** Maps equivalent semantic tags onto the button which controls them. */
export function canonicalMarkName(name: string): MarkName | null {
  const normalized = name.toLowerCase()
  if(normalized === "strong") return "b"
  if(normalized === "em") return "i"
  return markNameSet.has(normalized)? normalized as MarkName: null
}

/** Whether an element is an HTML wrapper controlled by the marks feature.
 * `strong` and `em` are included as the DOM aliases of bold and italic. */
export function isMarkElement(node: unknown) {
  if(!node || typeof node !== "object") return false
  const element = node as Partial<Element>
  return element.nodeType === 1
    && element.namespaceURI === htmlNamespace
    && typeof element.localName === "string"
    && canonicalMarkName(element.localName) !== null
}

/** A span carrying only the declarations managed by the inline style controls. */
export function isStyleMarkSpan(element: Element) {
  return element instanceof HTMLElement
    && element.localName === "span"
    && element.hasAttribute("style")
    && element.style.length > 0
    && Array.from({length: element.style.length}, (_, index) => element.style.item(index))
      .every(isStyleMarkName)
    && Array.from(element.attributes).every(attribute => attribute.name === "style" || (
      attribute.name === "class"
      && attribute.value.split(/\s+/).every(name => !name || name.startsWith("◆"))
    ))
}

function normalizedMarkAttributes(element: Element) {
  return Array.from(element.attributes).flatMap(attribute => {
    if(attribute.name !== "class") return [[attribute.name, attribute.value] as const]
    const classes = authoredClassValue(attribute.value, true)
    return classes? [[attribute.name, classes] as const]: []
  }).sort(([first], [second]) => first.localeCompare(second))
}

/** Whether adjacent mark wrappers may be joined without changing meaning. */
export function areEquivalentMarkElements(first: Element, second: Element) {
  if(!isMarkElement(first) || !isMarkElement(second) || first.localName !== second.localName) return false
  // Each inline popup owns a separate toggle and content relationship.
  if(first.classList.contains("ww-popup") || second.classList.contains("ww-popup")) return false
  // Adjacent ruby elements represent independent base/annotation sequences.
  if(first.localName === "ruby") return false
  const firstAttributes = normalizedMarkAttributes(first)
  const secondAttributes = normalizedMarkAttributes(second)
  return firstAttributes.length === secondAttributes.length
    && firstAttributes.every(([name, value], index) =>
      secondAttributes[index]?.[0] === name && secondAttributes[index]?.[1] === value,
    )
}

/** Widgets own their child DOM and are atomic to document-level normalization. */
function isWidgetElement(element: Element) {
  return element.localName.includes("-") || element.hasAttribute("is")
}

/** Joins adjacent text and equivalent marks in a command's affected content.
 * Unlike Node.normalize(), this leaves widget-owned descendants untouched. */
export function normalizeEditingContent(root: Element) {
  if(isWidgetElement(root)) return
  for(const child of Array.from(root.children)) {
    if(!isWidgetElement(child)) normalizeEditingContent(child)
  }
  let current: ChildNode | null = root.firstChild
  while(current) {
    const next: ChildNode | null = current.nextSibling
    // Range deletion can leave an empty separator between adjacent marks.
    // Remove it before testing the surviving siblings for equivalence.
    if(next instanceof Text && !next.length) {
      next.remove()
      continue
    }
    if(current instanceof Text) {
      if(next instanceof Text) {
        current.appendData(next.data)
        next.remove()
        continue
      }
      if(!current.length) current.remove()
    }
    if(current instanceof Element && next instanceof Element
      && !isWidgetElement(current) && !isWidgetElement(next)
      && areEquivalentMarkElements(current, next)) {
      current.append(...Array.from(next.childNodes))
      next.remove()
      normalizeEditingContent(current)
      continue
    }
    current = next
  }
}

export function markTagNames(name: MarkName) {
  if(name === "b") return ["b", "strong"] as const
  if(name === "i") return ["i", "em"] as const
  return [name] as const
}

/** The active editor keymap, displayed with platform-native modifier names. */
export function markShortcutLabel(option: MarkOption, applePlatform: boolean) {
  if(!option.shortcutKey) return ""
  const key = option.shortcutKey.toUpperCase()
  if(hasStandardMarkShortcut(option)) return applePlatform? `⌘${key}`: `Ctrl+${key}`
  return applePlatform? `⌥⇧${key}`: `Alt+Shift+${key}`
}
