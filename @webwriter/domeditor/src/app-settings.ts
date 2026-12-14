import {isOnApple} from "./utility"
import {excludedMarkNames, hasStandardMarkShortcut, primaryMarkOptions, secondaryMarkOptions} from "./marks"
import {graphicArrangeOperations, graphicShapeOptions, graphicViewportOperations} from "./graphic"
import type {DocumentLayoutMode} from "./document-layout"
import {storedCloudServices, type CloudService} from "./cloud-services"
import {normalizeProofreadingDictionary} from "./proofreading"
import {preferredDocumentLanguage} from "./document-languages"
import {linkKindOptions} from "./links"

/** Stable across upgrades. Old preferences resolve via layout.legacy. */
export type DefaultLayout = DocumentLayoutMode | `widget:${string}`
export const isDefaultLayout = (value: unknown): value is DefaultLayout =>
  value === "document" || value === "canvas" || value === "slides" || value === "board"
  || typeof value === "string" && /^widget:[a-z][a-z0-9._-]*-[a-z0-9._-]+:/.test(value)

export const APP_SETTINGS_STORAGE_KEY = "webwriter_app_settings_v1"
const shortcutsVersion = 4

export type AppCommand = {
  id: string
  section: "Document" | "Editor" | "Text" | "Insert" | "Table" | "Graphic"
  label: string
  description: string
  messages?: {subject: string, label?: string, description: string}
  icon: string
  action: string
  defaultShortcut?: (applePlatform: boolean) => string
  legacyShortcuts?: (applePlatform: boolean) => string[]
}

const primary = (key: string) => (applePlatform: boolean) => `${applePlatform ? "Meta" : "Ctrl"}+${key}`
// Use the existing alternate modifier for commands whose familiar bindings
// open browser windows/files or switch system input sources (Ctrl+Space).
const alternate = (key: string) => (_applePlatform: boolean) => `Alt+Shift+${key}`

export const toolboxTools = [
  {label: "Edit", icon: "Pencil", shortcutKey: "1"},
  {label: "Style", icon: "Theme", shortcutKey: null},
  {label: "AI", icon: "AI", shortcutKey: "3"},
  {label: "Review", icon: "Grammar", shortcutKey: "4"},
  {label: "Distribute", icon: "users-group", shortcutKey: "5"},
  {label: "Feedback", icon: "Comments", shortcutKey: "0"},
] as const
export type ToolboxTool = typeof toolboxTools[number]["label"]

const operationLabel = (operation: string) => operation
  .split("-")
  .map((part, index) => index ? part : `${part[0].toLocaleUpperCase()}${part.slice(1)}`)
  .join(" ")

/** User-facing application commands. Keeping this list declarative lets the
 * settings UI and keyboard dispatcher share one source of truth. */
export const appCommands: readonly AppCommand[] = [
  {id: "document.new", section: "Document", label: "New", description: "Create a new document", icon: "New", action: "New", defaultShortcut: alternate("N")},
  {id: "document.open", section: "Document", label: "Open", description: "Open a document", icon: "Open", action: "Open", defaultShortcut: alternate("F")},
  {id: "document.save", section: "Document", label: "Save", description: "Save the active document", icon: "Save", action: "Save", defaultShortcut: primary("S")},
  {id: "document.saveAs", section: "Document", label: "Save as", description: "Save the active document as a copy", icon: "Save as", action: "Save as", defaultShortcut: apple => `${apple ? "Meta" : "Ctrl"}+Shift+S`},
  {id: "document.print", section: "Document", label: "Print", description: "Print the active document", icon: "Print", action: "Print", defaultShortcut: primary("P")},
  {id: "document.download", section: "Document", label: "Download", description: "Download the active document", icon: "Download", action: "Download", defaultShortcut: alternate("D")},
  {id: "editor.undo", section: "Editor", label: "Undo", description: "Undo the last document change", icon: "Undo", action: "Undo", defaultShortcut: primary("Z")},
  {
    id: "editor.redo", section: "Editor", label: "Redo", description: "Redo the last undone document change",
    icon: "Redo", action: "Redo",
    defaultShortcut: apple => apple ? "Meta+Shift+Z" : "Ctrl+Y",
    legacyShortcuts: apple => apple ? [] : ["Ctrl+Shift+Z"],
  },
  {id: "editor.preview", section: "Editor", label: "Preview", description: "Toggle the document preview", icon: "Preview", action: "Preview", defaultShortcut: primary("Alt+P")},
  {id: "editor.focusAI", section: "Editor", label: "Focus AI bar", description: "Focus the AI prompt in the ribbon", icon: "AI", action: "focus-ai-bar", defaultShortcut: alternate("J")},
  ...toolboxTools.flatMap(({label, icon, shortcutKey}) => shortcutKey === null ? [] : [{
    id: `toolbox.${label.toLowerCase()}`,
    section: "Editor" as const,
    label: `Open ${label} toolbox`,
    description: `Show the ${label} toolbox`,
    messages: {subject: label, label: "Open {subject} toolbox", description: "Show the {subject} toolbox"},
    icon,
    action: `toolbox:${label}`,
    defaultShortcut: alternate(shortcutKey),
  }]),
  ...primaryMarkOptions.filter(option => !excludedMarkNames.includes(option.name)).map(option => ({
    id: `text.${option.name}`,
    section: "Text" as const,
    label: option.label,
    description: `Toggle ${option.label.toLocaleLowerCase()} formatting`,
    messages: {subject: option.label, description: "Toggle {subject} formatting"},
    icon: option.icon,
    action: `mark:${option.name}`,
    defaultShortcut: hasStandardMarkShortcut(option)
      ? primary(option.shortcutKey!.toLocaleUpperCase())
      : alternate(option.shortcutKey!.toLocaleUpperCase()),
    legacyShortcuts: hasStandardMarkShortcut(option)
      ? (apple: boolean) => [alternate(option.shortcutKey!.toLocaleUpperCase())(apple)]
      : undefined,
  })),
  ...secondaryMarkOptions.filter(option => !excludedMarkNames.includes(option.name)).map(option => ({
    id: `text.${option.name}`,
    section: "Text" as const,
    label: option.label,
    description: `Toggle ${option.label.toLocaleLowerCase()} formatting`,
    messages: {subject: option.label, description: "Toggle {subject} formatting"},
    icon: option.icon,
    action: `mark-detail:${option.name}`,
  })),
  {id: "text.crossReference", section: "Text", ...linkKindOptions["cross-reference"], description: "Link to a target in the document", defaultShortcut: alternate("R")},
  {id: "text.citation", section: "Text", ...linkKindOptions.citation, description: "Cite an external source", defaultShortcut: alternate("T")},
  {id: "text.popup", section: "Text", label: "Popup", description: "Toggle a popup on the selected text", icon: "Popup", action: "toggle-popup", defaultShortcut: alternate("Y")},
  {id: "text.attachment", section: "Text", label: "Attachment", description: "Add or remove an attachment mark", icon: "Attachment", action: "mark:attachment", defaultShortcut: alternate("E")},
  {id: "text.clear", section: "Text", label: "Clear formatting", description: "Remove text formatting", icon: "Clear", action: "removeMarks", defaultShortcut: alternate("Backspace")},
  {id: "text.fontFamily", section: "Text", label: "Font family", description: "Open the font family picker", icon: "Text", action: "font-picker:font-family", defaultShortcut: alternate("G")},
  {id: "text.fontSize", section: "Text", label: "Font size", description: "Open the font size picker", icon: "IncreaseFontSize", action: "font-picker:font-size", defaultShortcut: alternate("H")},
  {id: "text.increase", section: "Text", label: "Increase font size", description: "Increase the selected text size", icon: "IncreaseFontSize", action: "increaseFontSize", defaultShortcut: primary("Shift+>")},
  {id: "text.decrease", section: "Text", label: "Decrease font size", description: "Decrease the selected text size", icon: "DecreaseFontSize", action: "decreaseFontSize", defaultShortcut: primary("Shift+<")},
  {id: "insert.paragraph", section: "Insert", label: "Paragraph", description: "Insert paragraph content", icon: "Paragraph", action: "Paragraph", defaultShortcut: alternate("Enter")},
  // Read across the full Elements ribbon, then across its second row. Paragraph has its own shortcut.
  ...[
    ["list", "List", "List", "element:ul", "1"],
    ["table", "Table", "Table", "Table", "2"],
    ["graphic", "Graphic", "Graphic", "Graphic", "3"],
    ["website", "Website", "Website", "Website", "4"],
    ["heading", "Heading", "Heading", "Heading 1", "5"],
    ["details", "Details", "Details", "element:details", "6"],
    ["image", "Image", "Image", "Image", "7"],
    ["audio", "Audio", "Audio", "Audio", "8"],
    ["video", "Video", "Video", "Video", "9"],
    ["formula", "Formula", "Formula", "Formula", "9"],
  ].map(([id, label, icon, action, key]) => ({
    id: `insert.${id}`,
    section: "Insert" as const,
    label,
    description: `Insert ${label.toLocaleLowerCase()} content`,
    messages: {subject: label, description: "Insert {subject} content"},
    icon,
    action,
    defaultShortcut: key ? id === "formula" ? alternate(key) : primary(key) : undefined,
  })),
  ...[
    ["rowAbove", "Row above", "TableRowAbove", "table-row-above"],
    ["rowBelow", "Row below", "TableRowBelow", "table-row-below"],
    ["columnLeft", "Column left", "TableColumnLeft", "table-column-left"],
    ["columnRight", "Column right", "TableColumnRight", "table-column-right"],
    ["merge", "Merge cells", "TableMergeCells", "table-merge-cells"],
    ["splitCells", "Split cells", "TableSplitCells", "table-split-cells"],
    ["split", "Split table", "TableSplit", "table-split"],
    ["caption", "Caption", "TableCaption", "table-caption"],
  ].map(([id, label, icon, action]) => ({
    id: `table.${id}`,
    section: "Table" as const,
    label,
    description: `${label} in the active table`,
    messages: {subject: label, description: "{subject} in the active table"},
    icon,
    action,
  })),
  ...graphicShapeOptions.flatMap(shape => [{
    id: `graphic.insert.${shape.type}`,
    section: "Graphic" as const,
    label: `Insert ${shape.label}`,
    description: `Insert a graphic containing a ${shape.label.toLocaleLowerCase()}`,
    messages: {subject: shape.label, label: "Insert {subject}", description: "Insert a graphic containing a {subject}"},
    icon: shape.icon,
    action: `insert-graphic-shape:${shape.type}`,
  }, {
    id: `graphic.add.${shape.type}`,
    section: "Graphic" as const,
    label: `Add ${shape.label}`,
    description: `Add a ${shape.label.toLocaleLowerCase()} to the active graphic`,
    messages: {subject: shape.label, label: "Add {subject}", description: "Add a {subject} to the active graphic"},
    icon: shape.icon,
    action: `add-graphic-shape:${shape.type}`,
  }]),
  ...graphicArrangeOperations.map(operation => ({
    id: `graphic.arrange.${operation}`,
    section: "Graphic" as const,
    label: operationLabel(operation),
    description: `${operationLabel(operation)} in the active graphic`,
    messages: {subject: operationLabel(operation), description: "{subject} in the active graphic"},
    icon: operationLabel(operation),
    action: `arrange-graphic:${operation}`,
  })),
  ...graphicViewportOperations.filter(operation => operation !== "set-zoom").map(operation => ({
    id: `graphic.view.${operation}`,
    section: "Graphic" as const,
    label: operationLabel(operation),
    description: `${operationLabel(operation)} in the graphic canvas`,
    messages: {subject: operationLabel(operation), description: "{subject} in the graphic canvas"},
    icon: operation === "fit-content" ? "Fullscreen" : "Zoom",
    action: `navigate-graphic:${operation}`,
  })),
] as const

export const SNIPPET_LABEL_MAX_LENGTH = 250
export type UserSnippet = {id: string, label: string, html: string}

export type DocumentSettings = {
  proofreadingEnabled?: boolean
  commentHighlighting?: boolean
}

export function loadDocumentSettings(id: string | null): DocumentSettings {
  if(id === null) return {}
  try {
    const stored = globalThis.localStorage?.getItem(`webwriter_document_settings_v1:${id}`)
    if(!stored) return {}
    const value = JSON.parse(stored) as Partial<DocumentSettings> | null
    if(!value || typeof value !== "object") return {}
    return {
      ...(typeof value.proofreadingEnabled === "boolean" ? {proofreadingEnabled: value.proofreadingEnabled} : {}),
      ...(typeof value.commentHighlighting === "boolean" ? {commentHighlighting: value.commentHighlighting} : {}),
    }
  }
  catch {
    return {}
  }
}

export function persistDocumentSettings(id: string | null, settings: DocumentSettings) {
  if(id === null) return
  try {
    globalThis.localStorage?.setItem(`webwriter_document_settings_v1:${id}`, JSON.stringify({
      ...(typeof settings.proofreadingEnabled === "boolean" ? {proofreadingEnabled: settings.proofreadingEnabled} : {}),
      ...(typeof settings.commentHighlighting === "boolean" ? {commentHighlighting: settings.commentHighlighting} : {}),
    }))
  }
  catch {
    // Document settings remain active for this session when storage is unavailable.
  }
}

export type AppSettings = {
  localUsername: string
  cloudServices: CloudService[]
  activeCloudServiceId: string | null
  cloudServicesConfigured: boolean
  proofreadingDictionary: string[]
  proofreadingEnabledByDefault: boolean
  userSnippets: UserSnippet[]
  language: string
  keyboardLayout: KeyboardLayoutPreference
  alwaysShowTextKeyboard: boolean
  defaultLayout: DefaultLayout
  updateDocumentLanguage: boolean
  disableAI: boolean
  /** Lets the AI install catalog widget packages for a change; rejecting it removes them. */
  allowAIPackageInstall: boolean
  showGuidedTour: boolean
  autoReloadPackages: boolean
  autoUpdatePackages: boolean
  autosaveCloudOnBundleChange: boolean
  disableAnimations: boolean
  shortcuts: Record<string, string>
}

export function defaultAppSettings(applePlatform = isOnApple()): AppSettings {
  const navigator = globalThis.navigator
  const language = preferredDocumentLanguage([...(navigator?.languages ?? []), navigator?.language ?? ""])
  return {
    localUsername: "",
    cloudServices: [],
    activeCloudServiceId: null,
    cloudServicesConfigured: false,
    proofreadingDictionary: ["Edumix", "WebWriter"],
    proofreadingEnabledByDefault: true,
    userSnippets: [],
    language,
    keyboardLayout: "auto",
    alwaysShowTextKeyboard: false,
    defaultLayout: "document",
    updateDocumentLanguage: true,
    disableAI: false,
    allowAIPackageInstall: true,
    showGuidedTour: true,
    autoReloadPackages: true,
    autoUpdatePackages: true,
    autosaveCloudOnBundleChange: false,
    disableAnimations: false,
    shortcuts: Object.fromEntries(appCommands.map(command => [
      command.id,
      command.defaultShortcut?.(applePlatform) ?? "",
    ])),
  }
}

export function loadAppSettings(): AppSettings {
  const defaults = defaultAppSettings()
  try {
    const stored = globalThis.localStorage?.getItem(APP_SETTINGS_STORAGE_KEY)
    if(!stored) return defaults
    const value = JSON.parse(stored) as Partial<AppSettings> & {shortcutsVersion?: number; defaultTemplate?: DocumentLayoutMode; offlineUsername?: unknown; disableSpellChecking?: unknown}
    const savedShortcuts = value.shortcuts && typeof value.shortcuts === "object" ? value.shortcuts : undefined
    const assigned = new Set(appCommands.map(({id}) => savedShortcuts?.[id]).filter((shortcut): shortcut is string => typeof shortcut === "string")
      .map(shortcut => shortcut.replace(/^Physical:/, "")))
    const shortcuts = savedShortcuts
      ? Object.fromEntries(appCommands.map(command => [
        command.id,
        typeof savedShortcuts[command.id] === "string"
          ? savedShortcuts[command.id]
          : assigned.has(defaults.shortcuts[command.id]) ? "" : defaults.shortcuts[command.id],
      ]))
      : defaults.shortcuts
    // Older settings saved every unassigned insertion command as an empty
    // string. Upgrade those defaults once, without stealing a custom binding.
    if(!value.shortcutsVersion) {
      for(const command of appCommands) {
        const shortcut = defaults.shortcuts[command.id]
        if(command.section === "Insert" && shortcut && !shortcuts[command.id]
          && !Object.values(shortcuts).includes(shortcut)) {
          shortcuts[command.id] = shortcut
        }
      }
    }
    if((value.shortcutsVersion ?? 0) < 2) {
      // Only commands that previously had no default participate in this upgrade.
      for(const id of ["document.new", "document.open", "document.download", "editor.preview",
        "text.clear", "text.increase", "text.decrease", "insert.paragraph"]) {
        const shortcut = defaults.shortcuts[id]
        if(!shortcuts[id] && !Object.values(shortcuts).includes(shortcut)) shortcuts[id] = shortcut
      }
    }
    const savedVersion = value.shortcutsVersion ?? 0
    if(savedVersion < 4) {
      const formerInsertionOrder = ["heading", "details", "list", "table", "image", "graphic", "audio", "website", "video"]
      const reset = formerInsertionOrder.flatMap((name, index) => {
        const id = `insert.${name}`
        const binding = savedShortcuts?.[id]
        const key = index + 1
        return typeof binding !== "string" || !savedVersion && !binding || binding === `Ctrl+${key}` || binding === `Meta+${key}` ? [id] : []
      })
      const formula = shortcuts["insert.formula"]
      if(formula === "Alt+Shift+0" || savedVersion < 3 && (formula === "Ctrl+0" || formula === "Meta+0")) {
        reset.push("insert.formula")
      }
      if(typeof savedShortcuts?.["toolbox.feedback"] !== "string" || shortcuts["toolbox.feedback"] === "Alt+Shift+6") {
        reset.push("toolbox.feedback")
      }
      // Release all moved defaults before assigning new ones, keeping custom bindings first.
      for(const id of reset) shortcuts[id] = ""
      for(const id of reset) {
        const shortcut = defaults.shortcuts[id]
        const occupied = Object.entries(shortcuts).some(([other, binding]) => other !== id && binding.replace(/^Physical:/, "") === shortcut)
        shortcuts[id] = occupied ? "" : shortcut
      }
    }
    const cloudServices = storedCloudServices(value.cloudServices)
    const settings: AppSettings = {
      localUsername: typeof value.localUsername === "string" ? value.localUsername
        : typeof value.offlineUsername === "string" ? value.offlineUsername : "",
      cloudServices,
      activeCloudServiceId: cloudServices.some(service => service.id === value.activeCloudServiceId)
        ? value.activeCloudServiceId! : null,
      cloudServicesConfigured: value.cloudServicesConfigured === true,
      proofreadingDictionary: Array.isArray(value.proofreadingDictionary)
        ? normalizeProofreadingDictionary(value.proofreadingDictionary) : defaults.proofreadingDictionary,
      proofreadingEnabledByDefault: typeof value.proofreadingEnabledByDefault === "boolean"
        ? value.proofreadingEnabledByDefault
        : typeof value.disableSpellChecking === "boolean"
          ? !value.disableSpellChecking : defaults.proofreadingEnabledByDefault,
      userSnippets: Array.isArray(value.userSnippets) ? value.userSnippets.filter((snippet): snippet is UserSnippet =>
        Boolean(snippet && typeof snippet.id === "string" && snippet.id && typeof snippet.label === "string"
          && snippet.label && typeof snippet.html === "string" && snippet.html)) : [],
      language: typeof value.language === "string" && value.language ? value.language : defaults.language,
      keyboardLayout: typeof value.keyboardLayout === "string" && keyboardLayoutPreferences.includes(value.keyboardLayout as KeyboardLayoutPreference)
        ? value.keyboardLayout as KeyboardLayoutPreference : "auto",
      alwaysShowTextKeyboard: value.alwaysShowTextKeyboard === true,
      defaultLayout: isDefaultLayout(value.defaultLayout) ? value.defaultLayout
        : isDefaultLayout(value.defaultTemplate) ? value.defaultTemplate : defaults.defaultLayout,
      updateDocumentLanguage: typeof value.updateDocumentLanguage === "boolean"
        ? value.updateDocumentLanguage
        : defaults.updateDocumentLanguage,
      disableAnimations: typeof value.disableAnimations === "boolean"
        ? value.disableAnimations
        : defaults.disableAnimations,
      disableAI: typeof value.disableAI === "boolean" ? value.disableAI : defaults.disableAI,
      allowAIPackageInstall: typeof value.allowAIPackageInstall === "boolean" ? value.allowAIPackageInstall : defaults.allowAIPackageInstall,
      showGuidedTour: typeof value.showGuidedTour === "boolean"
        ? value.showGuidedTour
        : defaults.showGuidedTour,
      autoReloadPackages: typeof value.autoReloadPackages === "boolean"
        ? value.autoReloadPackages
        : defaults.autoReloadPackages,
      autoUpdatePackages: typeof value.autoUpdatePackages === "boolean"
        ? value.autoUpdatePackages
        : defaults.autoUpdatePackages,
      autosaveCloudOnBundleChange: typeof value.autosaveCloudOnBundleChange === "boolean"
        ? value.autosaveCloudOnBundleChange : defaults.autosaveCloudOnBundleChange,
      shortcuts,
    }
    if(savedVersion < shortcutsVersion || "offlineUsername" in value) persistAppSettings(settings)
    return settings
  }
  catch {
    return defaults
  }
}

export function persistAppSettings(settings: AppSettings) {
  try {
    globalThis.localStorage?.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({...settings,
      cloudServices: storedCloudServices(settings.cloudServices), shortcutsVersion}))
  }
  catch {
    // Settings remain active for this session when storage is unavailable.
  }
}

const keyFromEvent = (event: KeyboardEvent) => {
  if(/^Key[A-Z]$/.test(event.code)) return event.code.slice(3)
  if(/^Digit[0-9]$/.test(event.code)) return event.code.slice(5)
  if(/^F(?:[1-9]|1[0-2])$/.test(event.key)) return event.key
  if(event.key === " ") return "Space"
  if(event.key.length === 1) return event.key.toLocaleUpperCase()
  return event.key
}

/** Stable, layout-independent shortcut serialization used in localStorage. */
export function shortcutFromEvent(event: KeyboardEvent): string | null {
  const key = keyFromEvent(event)
  if(!key || ["Alt", "AltGraph", "Control", "Meta", "Shift"].includes(key)) return null
  const modifiers = [
    event.metaKey ? "Meta" : "",
    event.ctrlKey ? "Ctrl" : "",
    event.altKey ? "Alt" : "",
    event.shiftKey ? "Shift" : "",
  ].filter(Boolean)
  if(!modifiers.length && !/^F(?:[1-9]|1[0-2])$/.test(key)) return null
  return [...modifiers, key].join("+")
}

export function shortcutMatchesEvent(shortcut: string, event: KeyboardEvent) {
  return Boolean(shortcut) && shortcutFromEvent(event) === shortcut
}

/** The standard history shortcuts follow the produced letter; custom bindings
 * retain the physical-key semantics used by the shortcut recorder. */
export function isDefaultHistoryShortcut(commandId: string, shortcut: string, applePlatform = isOnApple()) {
  return (commandId === "editor.undo" || commandId === "editor.redo")
    && shortcut === appCommands.find(command => command.id === commandId)?.defaultShortcut?.(applePlatform)
}

export function commandForShortcutEvent(shortcuts: Record<string, string>, event: KeyboardEvent, applePlatform = isOnApple()) {
  const physical = shortcutFromEvent(event)
  if(!physical) return undefined
  // Explicit physical assignments take precedence if they overlap a standard binding.
  const assigned = appCommands.find(command => shortcuts[command.id]?.replace(/^Physical:/, "") === physical
    && !isDefaultHistoryShortcut(command.id, shortcuts[command.id], applePlatform))
  if(assigned) return assigned
  if(event.key.length !== 1) return undefined
  const logical = [...physical.split("+").slice(0, -1), event.key.toUpperCase()].join("+")
  return appCommands.find(command => isDefaultHistoryShortcut(command.id, shortcuts[command.id], applePlatform)
    && shortcuts[command.id] === logical)
}

export const keyboardLayoutPreferences = ["auto", "qwerty", "qwertz", "azerty", "awerty", "querty", "dvorak", "colemak", "workman"] as const
export type KeyboardLayoutPreference = typeof keyboardLayoutPreferences[number]
export type ShortcutLayout = {get(code: string): string | undefined}

/** The browser may not expose the layout map, or may deny access to it. */
export async function getShortcutLayout(): Promise<ShortcutLayout | undefined> {
  try {
    const keyboard = (navigator as Navigator & {keyboard?: {getLayoutMap(): Promise<ShortcutLayout>}}).keyboard
    return await keyboard?.getLayoutMap()
  }
  catch {
    return undefined
  }
}

const fallbackLayouts: Record<Exclude<KeyboardLayoutPreference, "auto">, ShortcutLayout> = {
  // These maps use the unshifted characters at the physical US key positions.
  qwerty: new Map(),
  qwertz: new Map([["KeyY", "z"], ["KeyZ", "y"]]),
  azerty: new Map([
    ["KeyA", "q"], ["KeyQ", "a"], ["KeyW", "z"], ["KeyZ", "w"], ["KeyM", ","],
    ["Digit1", "&"], ["Digit2", "é"], ["Digit3", '"'], ["Digit4", "'"], ["Digit5", "("],
    ["Digit6", "-"], ["Digit7", "è"], ["Digit8", "_"], ["Digit9", "ç"], ["Digit0", "à"],
  ]),
  awerty: new Map([["KeyQ", "ä"], ["KeyX", "ü"], ["KeyC", "ç"], ["KeyV", "ý"]]),
  querty: new Map([["KeyW", "ü"], ["KeyI", "İ"]]),
  dvorak: new Map([
    ["KeyQ", "'"], ["KeyW", ","], ["KeyE", "."], ["KeyR", "p"], ["KeyT", "y"],
    ["KeyY", "f"], ["KeyU", "g"], ["KeyI", "c"], ["KeyO", "r"], ["KeyP", "l"],
    ["KeyS", "o"], ["KeyD", "e"], ["KeyF", "u"], ["KeyG", "i"], ["KeyH", "d"],
    ["KeyJ", "h"], ["KeyK", "t"], ["KeyL", "n"], ["KeyZ", ";"], ["KeyX", "q"],
    ["KeyC", "j"], ["KeyV", "k"], ["KeyB", "x"], ["KeyN", "b"],
  ]),
  colemak: new Map([
    ["KeyE", "f"], ["KeyR", "p"], ["KeyT", "g"], ["KeyY", "j"], ["KeyU", "l"],
    ["KeyI", "u"], ["KeyO", "y"], ["KeyP", ";"], ["KeyS", "r"], ["KeyD", "s"],
    ["KeyF", "t"], ["KeyG", "d"], ["KeyJ", "n"], ["KeyK", "e"], ["KeyL", "i"], ["KeyN", "k"],
  ]),
  workman: new Map([
    ["KeyW", "d"], ["KeyE", "r"], ["KeyR", "w"], ["KeyT", "b"], ["KeyY", "j"],
    ["KeyU", "f"], ["KeyI", "u"], ["KeyO", "p"], ["KeyP", ";"], ["KeyD", "h"],
    ["KeyF", "t"], ["KeyH", "y"], ["KeyJ", "n"], ["KeyK", "e"], ["KeyL", "o"],
    ["KeyC", "m"], ["KeyV", "c"], ["KeyB", "v"], ["KeyN", "k"], ["KeyM", "l"],
  ]),
}

/** Language is only a fallback guess: document language is unrelated to the keyboard. */
export function effectiveShortcutLayout(preference: KeyboardLayoutPreference | undefined, detected?: ShortcutLayout): ShortcutLayout {
  if(preference && preference !== "auto") return fallbackLayouts[preference] ?? fallbackLayouts.qwerty
  if(detected) return detected
  const language = (globalThis.navigator?.languages?.[0] || globalThis.navigator?.language || "").toLowerCase().replace("_", "-")
  if(language === "tk" || language.startsWith("tk-")) return fallbackLayouts.awerty
  if((language === "az" || language.startsWith("az-")) && !language.includes("-cyrl")) return fallbackLayouts.querty
  if(language.startsWith("de") || language === "fr-ch") return fallbackLayouts.qwertz
  if(language.startsWith("fr") && !language.startsWith("fr-ca")) return fallbackLayouts.azerty
  return fallbackLayouts.qwerty
}

/** Resolve a standard history binding to the physical position used by the recorder. */
export function physicalShortcutForCommand(commandId: string, shortcut: string, layout: ShortcutLayout, applePlatform = isOnApple()) {
  if(!isDefaultHistoryShortcut(commandId, shortcut, applePlatform)) return shortcut.replace(/^Physical:/, "")
  const parts = shortcut.split("+")
  const letter = parts.at(-1)!
  const physical = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").find(key =>
    (layout.get(`Key${key}`) ?? key).toUpperCase() === letter)
  if(physical) parts[parts.length - 1] = physical
  return parts.join("+")
}

function shortcutLabel(part: string, layout?: ShortcutLayout) {
  const code = /^[A-Z]$/.test(part) ? `Key${part}` : /^[0-9]$/.test(part) ? `Digit${part}` : ""
  return (code && layout?.get(code))?.toUpperCase() || part
}

export function shortcutParts(shortcut: string, applePlatform = isOnApple(), layout?: ShortcutLayout) {
  const labels: Record<string, string> = applePlatform
    ? {Meta: "⌘ Command", Ctrl: "⌃ Control", Alt: "⌥ Option", Shift: "⇧ Shift", Space: "Space"}
    : {Meta: "Meta", Ctrl: "Ctrl", Alt: "Alt", Shift: "⇧ Shift", Space: "Space"}
  return shortcut.replace(/^Physical:/, "").split("+").filter(Boolean).map(part => labels[part] ?? shortcutLabel(part, layout))
}

export function formatShortcut(shortcut: string, applePlatform = isOnApple(), layout?: ShortcutLayout) {
  if(!shortcut) return ""
  shortcut = shortcut.replace(/^Physical:/, "")
  if(applePlatform) {
    const compact: Record<string, string> = {Meta: "⌘", Ctrl: "⌃", Alt: "⌥", Shift: "⇧"}
    return shortcut.split("+").map(part => compact[part] ?? shortcutLabel(part, layout)).join("")
  }
  return shortcut.split("+").map(part => shortcutLabel(part, layout)).join("+")
}

/** Combinations consumed by the current operating system or browser chrome
 * cannot be dependable application shortcuts, so the recorder rejects them. */
export function reservedShortcutReason(shortcut: string, applePlatform = isOnApple()) {
  const common = new Set(["F1", "F5", "F6", "F11", "F12", "Alt+F4"])
  const apple = new Set([
    "Meta+0", "Meta+L", "Meta+N", "Meta+Q", "Meta+R", "Meta+T", "Meta+W",
    "Meta+Shift+N", "Meta+Shift+R", "Meta+Shift+T", "Meta+Shift+W",
    "Meta+Alt+C", "Meta+Alt+I", "Meta+Alt+J", "Meta+Tab", "Meta+Shift+Tab",
  ])
  const other = new Set([
    "Ctrl+0", "Ctrl+L", "Ctrl+N", "Ctrl+R", "Ctrl+T", "Ctrl+W",
    "Ctrl+Shift+I", "Ctrl+Shift+J", "Ctrl+Shift+N", "Ctrl+Shift+T",
    "Ctrl+Tab", "Ctrl+Shift+Tab", "Ctrl+Alt+Delete",
  ])
  return common.has(shortcut) || (applePlatform ? apple : other).has(shortcut)
    ? "That shortcut is reserved by your system or browser. Press a different shortcut."
    : ""
}

export function builtinShortcuts(applePlatform = isOnApple()) {
  return new Set(appCommands.flatMap(command => [
    command.defaultShortcut?.(applePlatform) ?? "",
    ...(command.legacyShortcuts?.(applePlatform) ?? []),
  ]).filter(Boolean))
}
