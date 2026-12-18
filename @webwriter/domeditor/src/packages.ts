import type {WidgetEditingConfig, WidgetSchemaDefinition} from "./schema"
import {stripActiveContent} from "./active-content"
import {fetchNpmFile, fetchWithin, JSDELIVR_NPM_ENDPOINT, NPM_FILE_TIMEOUT_MS, NPM_REGISTRY_ENDPOINT, npmPublishedVersions} from "./npm-files"
import {intersects, maxSatisfying, satisfies, valid, validRange} from "semver"
import {toHexString} from "lib0/buffer"
import {digest} from "lib0/hash/sha256"
import {editingConfigKey, mergeEditingConfig, normalizeEditingConfig, packageKeywords, packageScriptPath, resolveCustomElementsManifestPath, resolvePackageExport} from "../../build/package-manifest.js"
import {localizedText} from "../../widget/locale.js"

export {JSDELIVR_NPM_ENDPOINT, NPM_REGISTRY_ENDPOINT}
export {editingConfigKey, mergeEditingConfig, normalizeEditingConfig, packageKeywords, resolvePackageExport}
export {localizedText}
export const NPM_SEARCH_ENDPOINT = "https://registry.npmjs.org/-/v1/search"
export const JSDELIVR_PACKAGE_FILES_ENDPOINT = "https://data.jsdelivr.com/v1/package"
export const WEBWRITER_PACKAGE_QUERY = "scope:webwriter keywords:webwriter-widget"
/** Storage key for the standalone editor's serialized installed packages. */
export const INSTALLED_PACKAGES_STORAGE_KEY = "webwriter_domeditor_installedPackages"
export const INSTALLED_PACKAGE_IMPORT_MAP_STORAGE_KEY = "webwriter_domeditor_packageImportMap"

export type LocalizedText = string | Record<string, string>

export type PackageExportTarget = string | {
  default?: PackageExportTarget
  import?: PackageExportTarget
  browser?: PackageExportTarget
  source?: PackageExportTarget
  [condition: string]: PackageExportTarget | undefined
}

export const webWriterPackageExportTypes = [
  {value: "widget", label: "Widget"},
  {value: "test", label: "Test"},
  {value: "migration", label: "Migration"},
  {value: "snippet", label: "Snippet"},
  {value: "theme", label: "Theme"},
  {value: "icon", label: "Package icon"},
  {value: "widget-icon", label: "Widget icon"},
  {value: "editing-config", label: "Editing config"},
  {value: "custom-elements", label: "Custom elements manifest"},
  {value: "other", label: "Other"},
] as const

export type WebWriterPackageExportType = typeof webWriterPackageExportTypes[number]["value"]

export type WebWriterPackageExportDescriptor = {
  type: WebWriterPackageExportType
  name: string
  source: string
}

const exportNameWithoutExtension = (value: string) => value.replace(/\.\*$/, "").replace(/\.(?:html?|m?js|css|ts|json)$/i, "")
const widgetExportPrefix = "./widgets/"
const widgetIconSuffix = ".icon.svg"
const isWidgetIconExport = (name: string) => name.startsWith(widgetExportPrefix) && name.endsWith(widgetIconSuffix)

/** Presents package export keys as the fields used by the Develop toolbox. */
export function describePackageExport(exportName: string, target: PackageExportTarget): WebWriterPackageExportDescriptor {
  let type: WebWriterPackageExportType = "other"
  let name = exportName
  if(exportName === "./migrate.js") [type, name] = ["migration", "migrate"]
  else if(exportName === "./icon") [type, name] = ["icon", "icon"]
  else if(isWidgetIconExport(exportName)) [type, name] = ["widget-icon", exportName.slice(widgetExportPrefix.length, -widgetIconSuffix.length)]
  else if(exportName === "./editing-config.json") [type, name] = ["editing-config", "editing-config"]
  else if(exportName === "./custom-elements.json") [type, name] = ["custom-elements", "custom-elements"]
  else if(exportName.startsWith("./widgets/")) [type, name] = ["widget", exportNameWithoutExtension(exportName.slice(10))]
  else if(exportName.startsWith("./tests/")) [type, name] = ["test", exportNameWithoutExtension(exportName.slice(8))]
  else if(exportName.startsWith("./snippets/")) [type, name] = ["snippet", exportNameWithoutExtension(exportName.slice(11))]
  else if(exportName.startsWith("./themes/")) [type, name] = ["theme", exportNameWithoutExtension(exportName.slice(9))]

  const source = typeof target === "string"
    ? target
    : resolvePackageExport(target.source) ?? resolvePackageExport(target) ?? ""
  return {type, name, source}
}

/** Builds the documented export key for a toolbox type/name pair. */
export function webWriterPackageExportName(type: WebWriterPackageExportType, name: string) {
  const trimmed = name.trim().replace(/^\.\//, "")
  if(type === "migration") return "./migrate.js"
  if(type === "icon") return "./icon"
  if(type === "widget-icon") return `${widgetExportPrefix}${trimmed.replace(/^widgets\//, "").replace(/\.icon\.svg$/, "")}${widgetIconSuffix}`
  if(type === "editing-config") return "./editing-config.json"
  if(type === "custom-elements") return "./custom-elements.json"
  if(type === "widget") return `./widgets/${exportNameWithoutExtension(trimmed)}.*`
  if(type === "test") return `./tests/${exportNameWithoutExtension(trimmed)}.*`
  if(type === "snippet") return `./snippets/${exportNameWithoutExtension(trimmed)}.html`
  if(type === "theme") return `./themes/${exportNameWithoutExtension(trimmed)}.html`
  return name.trim().startsWith(".") ? name.trim() : `./${name.trim()}`
}

/** Source path used when creating a new package export of each toolbox type. */
export function defaultPackageExportSource(type: WebWriterPackageExportType, name: string) {
  if(type === "test") return `./tests/${name}.test.ts`
  if(type === "migration") return "./src/migrate.ts"
  if(type === "snippet") return `./src/snippets/${name}.html`
  if(type === "theme") return `./src/themes/${name}.css`
  if(type === "icon") return "./src/icon.svg"
  if(type === "widget-icon") return `./src/widgets/${name}${widgetIconSuffix}`
  if(type === "editing-config") return "./editing-config.json"
  if(type === "custom-elements") return "./custom-elements.json"
  if(type === "other") return `./src/${name}`
  return `./src/widgets/${name}.ts`
}

/** Changes the source condition without discarding build/default conditions. */
export function withPackageExportSource(target: PackageExportTarget, source: string): PackageExportTarget {
  return typeof target === "string" ? source : {...target, source}
}

export type PackageEditingConfigEntry = WidgetEditingConfig & {
  label?: LocalizedText
  description?: LocalizedText
  /** Groups this insertable in a second-level insertion menu. */
  category?: LocalizedText
  uninsertable?: boolean
  /** Override the icon inferred from this snippet's root element. */
  iconWidget?: string
  /** Override the child label and ribbon icon under a specific parent widget. */
  presentationByParent?: Record<string, {label: LocalizedText, icon: string}>
  /** Optional package names required when inserting this snippet. */
  dependencies?: string[]
  compatibleHosts?: string[]
  equivalentTo?: string[]
  compatibleSnippets?: {category?: LocalizedText}
  [key: string]: unknown
}

/** Options the editor reads from an editing-config entry. */
export const packageEditingConfigOptions = [
  "label", "description", "category", "uninsertable", "group", "inline", "content", "isolating", "marks", "propagateEvents", "sharedData",
  "split", "editableSlots", "excludedDescendants", "derivedAttributes", "structuralEditing", "iconWidget", "presentationByParent", "layout", "dependencies",
  "compatibleHosts", "equivalentTo", "compatibleSnippets",
] as const

export type PackageEditingConfig = Record<string, PackageEditingConfigEntry>

export type WebWriterPackageManifest = {
  name: string
  version: string
  dependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  description?: string
  keywords?: string[]
  author?: PersonMetadata
  contributors?: PersonMetadata[]
  license?: string
  homepage?: string
  repository?: string | {url?: string}
  bugs?: string | {url?: string}
  exports?: Record<string, PackageExportTarget>
  customElements?: string
  editingConfig?: PackageEditingConfig
}

export type PersonMetadata = string | {
  name?: string
  username?: string
  email?: string
  url?: string
}

/** A `./tests/*` export, run on demand in an isolated frame. */
export type PackageTest = {
  name: string
  scriptUrl: string
  styleUrl?: string
}

/** One test case reported through the `test-update` events of
 * `@webwriter/build/test`. */
export type PackageTestCase = {
  id: string
  path: string[]
  passed: boolean
  duration?: number
  timedOut?: boolean
}

export type PackageTestResult = {
  status: "passed" | "failed" | "timeout" | "error"
  tests: PackageTestCase[]
  error?: string
}

/** Longest time a package test module may run before it is stopped. */
export const packageTestTimeout = 60_000

export type PackageMember = {
  id: string
  packageName: string
  packageVersion: string
  exportName: string
  kind: "widget" | "snippet"
  label: string
  description?: string
  insertable: boolean
  iconUrl?: string
  layoutPreviewUrl?: string
  tagName?: string
  htmlUrl?: string
  scriptUrl?: string
  styleUrl?: string
  editingConfig?: PackageEditingConfigEntry
}

export type PackageInsertionItem = {
  section: "Packages"
  name: string
  presentationByParent?: PackageEditingConfigEntry["presentationByParent"]
  label?: LocalizedText
  packageName: string
  packageLabel?: LocalizedText
  kind: "widget" | "snippet"
  category?: LocalizedText
  description?: string
  iconUrl?: string
  tag?: string
  htmlUrl?: string
  packageAction?: string
  /** Non-insertable members still provide names and icons for existing widgets. */
  insertable?: boolean
}

export type WebWriterPackage = {
  developerSource?: {kind: "local", path: string} | {kind: "git", repository: string, ref: string, path: string, commit: string}
  name: string
  version: string
  label: string
  description?: string
  iconUrl?: string
  /** Preview exports resolved against the resource URLs of a local package. */
  previewUrls?: Record<string, string>
  authors: string[]
  license?: string
  deprecated?: string
  keywords: string[]
  links: {
    npm?: string
    homepage?: string
    repository?: string
    bugs?: string
  }
  members: PackageMember[]
  scripts: string[]
  styles: string[]
  /** Resolved `./migrate.js` export. It never runs in the editor document. */
  migrationUrl?: string
  tests?: PackageTest[]
  editingConfig?: PackageEditingConfig
  manifest?: WebWriterPackageManifest
}

export type CompatibleSnippet = PackageMember & {
  host: PackageMember & {tagName: string}
  source: PackageMember
}

export const PACKAGE_DOCUMENTATION_MAX_BYTES = 1_000_000
/** Manifests copy inherited members into every class, so a package with many
 * widgets on one base class easily exceeds the documentation limit. */
export const CUSTOM_ELEMENTS_MANIFEST_MAX_BYTES = 8_000_000
export const PACKAGE_DOCUMENTATION_MAX_LINES = 200
export const PACKAGE_DOCUMENTATION_MAX_CHARS = 20_000

export class PackageDocumentationTooLargeError extends RangeError {
  constructor(message: string) {
    super(message)
    this.name = "PackageDocumentationTooLargeError"
  }
}

export type PackageDocumentationReadOptions = {
  /** One-based line number at which the returned excerpt starts. */
  startLine?: number
  /** Character offset within startLine (0-based), for continuing a long line. */
  lineOffset?: number
  /** Number of lines to return, capped by PACKAGE_DOCUMENTATION_MAX_LINES. */
  lineCount?: number
  /** Internal lower character ceiling for model-facing reads. */
  maxCharacters?: number
  signal?: AbortSignal
}

export type PackageDocumentationUnavailableReason =
  | "not-found"
  | "too-large"
  | "fetch-failed"
  | "read-failed"

export type PackageDocumentationResult = {
  source: "published" | "local"
  packageName: string
  version: string
  localRevision?: number
  status: "available"
  path: string
  markdown: string
  startLine: number
  endLine: number
  totalLines: number
  nextStartLine?: number
  next?: {startLine: number, lineOffset: number, lineCount: number}
} | {
  source: "published" | "local"
  packageName: string
  version: string
  localRevision?: number
  status: "unavailable"
  reason: PackageDocumentationUnavailableReason
  message: string
  path?: string
}

/** Validates pagination and returns a character and line bounded excerpt. */
export function packageDocumentationExcerpt(markdown: string, options: PackageDocumentationReadOptions = {}) {
  const lines = markdown.split(/\r\n?|\n/)
  const startLine = options.startLine === undefined ? 1 : options.startLine
  const lineOffset = options.lineOffset === undefined ? 0 : options.lineOffset
  const lineCount = options.lineCount === undefined ? PACKAGE_DOCUMENTATION_MAX_LINES : options.lineCount
  const maxCharacters = options.maxCharacters === undefined ? PACKAGE_DOCUMENTATION_MAX_CHARS : options.maxCharacters
  if(!Number.isSafeInteger(startLine) || startLine < 1) throw new TypeError("Documentation startLine must be a positive integer")
  if(!Number.isSafeInteger(lineOffset) || lineOffset < 0) throw new TypeError("Documentation lineOffset must be a nonnegative integer")
  if(!Number.isSafeInteger(lineCount) || lineCount < 1) throw new TypeError("Documentation lineCount must be a positive integer")
  if(!Number.isSafeInteger(maxCharacters) || maxCharacters < 1 || maxCharacters > PACKAGE_DOCUMENTATION_MAX_CHARS) throw new TypeError(`Documentation maxCharacters must be from 1 to ${PACKAGE_DOCUMENTATION_MAX_CHARS}`)
  if(startLine > lines.length) throw new RangeError(`Documentation startLine must be at most ${lines.length}`)
  if(lineOffset > lines[startLine - 1].length) throw new RangeError(`Documentation lineOffset must be at most ${lines[startLine - 1].length}`)
  const boundedLineCount = Math.min(lineCount, PACKAGE_DOCUMENTATION_MAX_LINES)
  const normalized = lines.join("\n")
  const lineStarts: number[] = []
  let cursor = 0
  for(const line of lines) { lineStarts.push(cursor); cursor += line.length + 1 }
  const absoluteStart = lineStarts[startLine - 1] + lineOffset
  const lastRequestedLine = Math.min(lines.length, startLine + boundedLineCount - 1)
  const emptyLinePage = lastRequestedLine === startLine && lines[startLine - 1].length === 0
  const rangeEnd = lastRequestedLine < lines.length
    ? lineStarts[lastRequestedLine - 1] + lines[lastRequestedLine - 1].length + (lineOffset > 0 || emptyLinePage ? 1 : 0)
    : normalized.length
  if(absoluteStart > rangeEnd) throw new RangeError("Documentation cursor is outside the requested line range")
  let absoluteEnd = Math.min(rangeEnd, absoluteStart + maxCharacters)
  // Avoid returning a lone UTF-16 surrogate when the budget allows a shorter
  // valid page. (With a one-code-unit budget, splitting is unavoidable.)
  if(absoluteEnd > absoluteStart + 1 && absoluteEnd < rangeEnd
    && absoluteEnd < normalized.length
    && normalized.charCodeAt(absoluteEnd - 1) >= 0xD800 && normalized.charCodeAt(absoluteEnd - 1) <= 0xDBFF
    && normalized.charCodeAt(absoluteEnd) >= 0xDC00 && normalized.charCodeAt(absoluteEnd) <= 0xDFFF) absoluteEnd--
  const excerpt = normalized.slice(absoluteStart, absoluteEnd)
  let cursorLineIndex = startLine - 1
  while(cursorLineIndex + 1 < lineStarts.length && lineStarts[cursorLineIndex + 1] <= absoluteEnd) cursorLineIndex++
  const nextStartLine = cursorLineIndex + 1
  const nextLineOffset = absoluteEnd - lineStarts[cursorLineIndex]
  const lineRangeContinues = lastRequestedLine < lines.length && absoluteEnd === rangeEnd
  const hasNext = absoluteEnd < normalized.length
  // Keep the separator between ordinary pages in the next page, so concatenating
  // all markdown pages reproduces the normalized README exactly. nextStartLine
  // remains as a compatibility hint; `next` is the authoritative cursor.
  const atLinePageBoundary = lineRangeContinues && absoluteEnd < lineStarts[lastRequestedLine]
  const next = atLinePageBoundary
    ? {startLine: lastRequestedLine, lineOffset: lines[lastRequestedLine - 1].length, lineCount: boundedLineCount}
    : lineRangeContinues
      ? {startLine: lastRequestedLine + 1, lineOffset: 0, lineCount: boundedLineCount}
      : hasNext ? {startLine: nextStartLine, lineOffset: nextLineOffset, lineCount: boundedLineCount} : undefined
  return {
    markdown: excerpt,
    startLine,
    endLine: Math.min(lastRequestedLine, Math.max(startLine, cursorLineIndex + 1)),
    totalLines: lines.length,
    ...(next ? {
      ...(atLinePageBoundary ? {nextStartLine: lastRequestedLine + 1} : next.lineOffset === 0 ? {nextStartLine: next.startLine} : {}),
      next,
    } : {}),
  }
}

export const packageMemberAction = (member: Pick<PackageMember, "id">) => `package-member:${member.id}`
export const packageAction = (pkg: Pick<WebWriterPackage, "name">) => `package:${pkg.name}`
export const packageToggleAction = (pkg: Pick<WebWriterPackage, "name">) => `package-toggle:${pkg.name}`
export const packageUpdateAction = (pkg: Pick<WebWriterPackage, "name">) => `package-update:${pkg.name}`

const packageVersionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

export const packageVersionMajor = (version: string) => packageVersionPattern.exec(version)?.[1]

/** Only stable releases are offered as updates. Build metadata does not change precedence. */
export function packageUpdateKind(current: string, candidate: string): "compatible" | "major" | undefined {
  const from = packageVersionPattern.exec(current)
  const to = packageVersionPattern.exec(candidate)
  if(!from || !to || to[4]) return
  for(let component = 1; component <= 3; component++) {
    if(to[component] !== from[component]) {
      return BigInt(to[component]) > BigInt(from[component]) ? component === 1 ? "major" : "compatible" : undefined
    }
  }
  if(from[4]) return "compatible"
}

export function packageMemberIcon(pkg: WebWriterPackage, member?: PackageMember) {
  if(member?.kind === "widget" && member.tagName
    && !pkg.manifest?.exports?.[webWriterPackageExportName("widget-icon", member.tagName)]) return pkg.iconUrl ?? member.iconUrl
  return member?.iconUrl ?? pkg.iconUrl
}

/** Resolves the visible category in the current language. */
export function packageCategoryLabel(category: LocalizedText | undefined, locale: string) {
  const label = localizedText(category, locale)
  return typeof label === "string" ? label.trim() || undefined : undefined
}

export function packageMemberCategory(member: PackageMember, locale = "en") {
  return packageCategoryLabel(member.editingConfig?.category, locale)
}

export const isPackageName = (value: unknown): value is string =>
  typeof value === "string" && /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/.test(value)

const isWidgetTag = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z][a-z0-9._-]*-[a-z0-9._-]*$/.test(value)

export const isPresentationByParent = (value: unknown): value is NonNullable<PackageEditingConfigEntry["presentationByParent"]> =>
  isRecord(value) && Object.entries(value).every(([tag, entry]) => isWidgetTag(tag) && isRecord(entry)
    && isLocalizedText(entry.label) && typeof entry.icon === "string" && entry.icon.length > 0)

export const isPackageLayout = (value: unknown): value is NonNullable<PackageEditingConfigEntry["layout"]> =>
  isRecord(value) && (value.host === undefined || isWidgetTag(value.host))
    && (value.variant === undefined || typeof value.variant === "string" && value.variant.trim().length > 0)
    && (value.order === undefined || Number.isFinite(value.order))
    && (value.viewport === undefined || value.viewport === "infinite")
    && (value.preview === undefined || typeof value.preview === "string" && value.preview.startsWith("./"))

export function parsePackageWidgetReference(value: unknown) {
  if(typeof value !== "string") return
  const separator = value.lastIndexOf("/widgets/")
  if(separator === -1) return
  const name = value.slice(0, separator)
  const tag = value.slice(separator + "/widgets/".length)
  if(isPackageName(name) && isWidgetTag(tag)) return {name, tag}
}

export const isCompatibleSnippetsConfig = (value: unknown): value is NonNullable<PackageEditingConfigEntry["compatibleSnippets"]> =>
  isRecord(value) && (value.category === undefined || isLocalizedText(value.category))

export function packageOptionalDependencyRange(manifest: WebWriterPackageManifest | undefined, name: string) {
  const dependencies = manifest?.optionalDependencies
  const range = isRecord(dependencies) && Object.hasOwn(dependencies, name) && dependencies[name]
  return typeof range === "string" && range.trim() && validRange(range) ? range : undefined
}

export function packageMemberConfig(pkg: WebWriterPackage, member: PackageMember) {
  const key = editingConfigKey(member.exportName)
  return member.editingConfig ?? pkg.editingConfig?.[key] ?? pkg.manifest?.editingConfig?.[key]
}

function packageRootConfig(pkg: WebWriterPackage) {
  return pkg.editingConfig?.["."] ?? pkg.manifest?.editingConfig?.["."]
}

export function packageInsertionLabel(item: Pick<PackageInsertionItem, "label" | "name">, locale: string) {
  return localizedText(item.label, locale) ?? localizedText(item.label, "en") ?? item.name
}

export function packageDisplayText(pkg: WebWriterPackage, field: "label", locale: string, member?: PackageMember): string
export function packageDisplayText(pkg: WebWriterPackage, field: "description", locale: string, member?: PackageMember): string | undefined
export function packageDisplayText(
  pkg: WebWriterPackage,
  field: "label" | "description",
  locale: string,
  member?: PackageMember,
) {
  const config = member ? packageMemberConfig(pkg, member) : packageRootConfig(pkg)
  return localizedText(config?.[field], locale)
    ?? localizedText(config?.[field], "en")
    ?? (!member && field === "description" ? pkg.manifest?.description : undefined)
    ?? (member ?? pkg)[field]
}

export function packageSnippetDependencies(pkg: WebWriterPackage, member: PackageMember) {
  const dependencies = packageMemberConfig(pkg, member)?.dependencies
  if(member.kind !== "snippet" || dependencies === undefined) return []
  if(!Array.isArray(dependencies) || !dependencies.every(isPackageName)) {
    throw new TypeError(`Snippet '${member.label}' requires a list of package names in dependencies`)
  }
  return [...new Set(dependencies)].map(name => {
    const range = packageOptionalDependencyRange(pkg.manifest, name)
    if(!range) throw new Error(`Snippet '${member.label}' requires a version range for ${name} in optionalDependencies`)
    return {name, range}
  })
}

export function packageMemberNeedsPreparation(pkg: WebWriterPackage, member: PackageMember) {
  if(isCompatibleSnippet(member)) return true
  if(member.kind !== "snippet") return false
  const value = packageMemberConfig(pkg, member)?.dependencies
  return value !== undefined && (!Array.isArray(value) || value.length > 0)
}

export const isCompatibleSnippet = (member: PackageMember): member is CompatibleSnippet => "host" in member

type WidgetEndpoint = {key: string, range: string}
type WidgetEquivalence = {a: WidgetEndpoint, b: WidgetEndpoint}
const widgetKey = (pkg: string, tag: string) => `${pkg}#${tag}`
const packageActionEncoder = new TextEncoder()

const versionRangesOverlap = (a: string, b: string) =>
  valid(a) ? satisfies(a, b) : valid(b) ? satisfies(b, a) : intersects(a, b)

function widgetEndpoints(pkg: WebWriterPackage, references: unknown): WidgetEndpoint[] {
  if(!Array.isArray(references)) return []
  return references.flatMap(value => {
    const reference = parsePackageWidgetReference(value)
    if(!reference) return []
    const range = reference.name === pkg.name ? valid(pkg.version) : packageOptionalDependencyRange(pkg.manifest, reference.name)
    return range ? [{key: widgetKey(reference.name, reference.tag), range}] : []
  })
}

/** Builds the insertable variants from the installed package set. An equivalent
 * widget may refer to a canonical widget whose package has yet to be installed. */
export function packageCompatibleSnippets(packages: readonly WebWriterPackage[]) {
  const hosts = new Map<string, {member: CompatibleSnippet["host"], category?: LocalizedText}>()
  const graph = new Map<string, WidgetEquivalence[]>()
  for(const pkg of packages) for(const member of pkg.members) {
    if(member.kind !== "widget" || !isWidgetTag(member.tagName) || !valid(pkg.version)) continue
    const key = widgetKey(pkg.name, member.tagName)
    const config = packageMemberConfig(pkg, member)
    if(isCompatibleSnippetsConfig(config?.compatibleSnippets)) {
      hosts.set(key, {member: {...member, tagName: member.tagName}, category: config.compatibleSnippets.category})
    }
    for(const target of widgetEndpoints(pkg, config?.equivalentTo)) {
      if(key === target.key) continue
      const edge = {a: {key, range: pkg.version}, b: target}
      for(const endpoint of [edge.a, edge.b]) {
        const edges = graph.get(endpoint.key)
        if(edges) edges.push(edge)
        else graph.set(endpoint.key, [edge])
      }
    }
  }
  const variants: CompatibleSnippet[] = []
  if(!hosts.size) return variants
  for(const pkg of packages) for(const source of pkg.members) {
    if(!source.insertable) continue
    const pending: {point: WidgetEndpoint, previous?: WidgetEquivalence}[] =
      widgetEndpoints(pkg, packageMemberConfig(pkg, source)?.compatibleHosts).map(point => ({point}))
    const visited = new Set<WidgetEndpoint>()
    const matched = new Set<string>()
    for(const {point, previous} of pending) {
      if(visited.has(point)) continue
      visited.add(point)
      const host = hosts.get(point.key)
      if(host && source.id !== host.member.id && !matched.has(point.key) && satisfies(host.member.packageVersion, point.range)) {
        matched.add(point.key)
        variants.push({
          id: `compatible:${toHexString(digest(packageActionEncoder.encode(JSON.stringify([host.member.id, source.id]))))}`,
          packageName: host.member.packageName,
          packageVersion: host.member.packageVersion,
          exportName: host.member.exportName,
          kind: "snippet",
          label: source.label,
          description: source.description,
          iconUrl: packageMemberIcon(pkg, source),
          insertable: true,
          editingConfig: {category: host.category, label: packageMemberConfig(pkg, source)?.label,
            description: packageMemberConfig(pkg, source)?.description},
          host: host.member,
          source,
        })
      }
      for(const edge of graph.get(point.key) ?? []) {
        if(edge === previous) continue
        const [from, to] = edge.a.key === point.key ? [edge.a, edge.b] : [edge.b, edge.a]
        if(versionRangesOverlap(point.range, from.range)) pending.push({point: to, previous: edge})
      }
    }
  }
  return variants
}

export function packageInsertionItems(packages: WebWriterPackage[], includeUninsertable = false): PackageInsertionItem[] {
  const compatible = packageCompatibleSnippets(packages)
  return packages.flatMap(pkg => [...pkg.members, ...compatible.filter(member => member.packageName === pkg.name)]
    .filter(member => member.insertable || includeUninsertable)
    .map(member => {
      const {category: configuredCategory, label, presentationByParent} = packageMemberConfig(pkg, member) ?? {}
      const packageLabel = packageRootConfig(pkg)?.label
      const category = typeof configuredCategory === "string" ? configuredCategory.trim()
        : isLocalizedText(configuredCategory) ? configuredCategory : undefined
      return {
        section: "Packages" as const,
        name: member.kind === "widget" && member.tagName && (!member.label || member.label === member.tagName || member.label === titleCase(member.exportName))
          ? widgetNameLabel(member.tagName) : member.label,
        ...(label ? {label} : {}),
        ...(member.kind === "widget" && isPresentationByParent(presentationByParent) ? {presentationByParent} : {}),
        packageName: member.packageName,
        ...(packageLabel ? {packageLabel} : {}),
        kind: member.kind,
        ...(category ? {category} : {}),
        description: member.description,
        iconUrl: packageMemberIcon(pkg, member),
        ...(member.tagName ? {tag: member.tagName} : {}),
        ...(member.htmlUrl ? {htmlUrl: member.htmlUrl} : {}),
        ...(packageMemberNeedsPreparation(pkg, member) ? {packageAction: packageMemberAction(member)} : {}),
        ...(!member.insertable ? {insertable: false} : {}),
      }
    }))
}

/** Resolves the installed widget tags and the editing settings that contribute
 * their node groups and nested-content models to the document schema. */
export function packageWidgetSchemaDefinitions(packages: WebWriterPackage[]): WidgetSchemaDefinition[] {
  const definitions = packages.flatMap(pkg => pkg.members.flatMap(member => {
    if(member.kind !== "widget" || !member.tagName) return []
    const editingConfig = member.editingConfig
      ?? pkg.editingConfig?.[configKey(member.exportName)]
      ?? pkg.manifest?.editingConfig?.[configKey(member.exportName)]
      ?? {}
    return [{tagName: member.tagName, editingConfig}]
  }))
  return [...new Map(definitions.map(definition => [definition.tagName, definition])).values()]
}

declare global {
  /** Installed package members, including non-insertable widgets for presentation. */
  var DOMEDITOR_PACKAGE_ITEMS: PackageInsertionItem[] | undefined
}

type NpmSearchPackage = {
  name: string
  version: string
  description?: string
  keywords?: string[]
  publisher?: PersonMetadata
  maintainers?: PersonMetadata[]
  license?: string
  links?: WebWriterPackage["links"]
}

type NpmSearchResponse = {
  objects?: Array<{package?: NpmSearchPackage}>
  total?: number
}

type NpmRegistryManifest = WebWriterPackageManifest & {deprecated?: string}

const extensionPattern = /\.(?:html?|m?js|css|ts)$/i

const titleCase = (value: string) => value
  .replace(/^\.\/(?:widgets|snippets|tests)\//, "")
  .replace(/\.\*$/, "")
  .replace(extensionPattern, "")
  .replaceAll(/[-_]+/g, " ")
  .replace(/\b\w/g, letter => letter.toUpperCase())

export const packageNameLabel = (name: string) => titleCase(name.split("/").at(-1) ?? name)

export const widgetNameLabel = (name: string) => titleCase(name.replace(/^[^-]+-/, ""))

const configKey = editingConfigKey

const normalizePath = (value: string) => value.replace(/^\.\//, "")

const packagePath = (path: string) => {
  const normalized = normalizePath(path)
  const segments = normalized.split("/")
  if(!normalized || segments.some(segment => !segment || segment === "." || segment === ".." || segment.includes("\\"))) {
    throw new TypeError("Package asset paths cannot contain traversal segments")
  }
  return segments
}

const packageListingPath = (path: string) => path.replace(/^\/|^\.\//, "")

/** The package-relative path of a package's custom elements manifest: its
 * `customElements` field or `./custom-elements.json` export, as written by
 * `@webwriter/build document`. */
export function customElementsManifestPath(manifest?: Pick<WebWriterPackageManifest, "customElements" | "exports">) {
  const path = resolveCustomElementsManifestPath(manifest)
  return path ? packageListingPath(path) : undefined
}

function packageSvgPath(manifest: WebWriterPackageManifest, name: string) {
  const target = resolvePackageExport(manifest.exports?.[name])
  if(!target || !/^\.\/[^*?#\\]+\.svg$/i.test(target)) return
  try { return packagePath(target).join("/") }
  catch { return undefined }
}

/** Builds a pinned jsDelivr URL while retaining the slash in scoped names. */
export function packageCdnUrl(name: string, version: string, path: string) {
  const safePath = packagePath(path).map(encodeURIComponent).join("/")
  return `${JSDELIVR_NPM_ENDPOINT}/${name}@${encodeURIComponent(version)}/${safePath}`
}

const packageManifestUrl = (name: string, version: string) =>
  `${NPM_REGISTRY_ENDPOINT}/${encodeURIComponent(name)}/${encodeURIComponent(version)}`

const readmePathCandidates = (files?: Set<string>) => {
  const listed = [...(files ?? [])]
    .map(packageListingPath)
    .filter(path => path.split("/").length === 1 && /^readme(?:\.md|\.markdown|\.txt)$/i.test(path))
    .sort((left, right) => {
      const rank = (path: string) => path.toLowerCase() === "readme.md" ? 0 : 1
      return rank(left) - rank(right) || left.localeCompare(right)
    })
  return [...new Set([...listed, "README.md", "readme.md", "README.markdown", "readme.markdown", "README.txt"])]
}

const abortReason = (signal: AbortSignal | undefined) => signal?.reason
  ?? new DOMException("The operation was aborted", "AbortError")

const throwIfAborted = (signal: AbortSignal | undefined) => {
  if(signal?.aborted) throw abortReason(signal)
}

const textByteLength = (value: string) => new TextEncoder().encode(value).byteLength

async function boundedResponseText(response: Response, maximumBytes: number, signal?: AbortSignal) {
  throwIfAborted(signal)
  if(!response.body) {
    const text = await response.text()
    throwIfAborted(signal)
    if(textByteLength(text) > maximumBytes) throw new PackageDocumentationTooLargeError(`Package documentation exceeds the ${maximumBytes}-byte limit.`)
    return text
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  const onAbort = () => { void reader.cancel(abortReason(signal)) }
  signal?.addEventListener("abort", onAbort, {once: true})
  try {
    while(true) {
      throwIfAborted(signal)
      const next = await reader.read()
      if(next.done) break
      size += next.value.byteLength
      if(size > maximumBytes) throw new PackageDocumentationTooLargeError(`Package documentation exceeds the ${maximumBytes}-byte limit.`)
      chunks.push(next.value)
    }
  }
  catch(error) {
    try { await reader.cancel(error) }
    catch {
      // The response may already be cancelled by the abort handler.
    }
    throw error
  }
  finally {
    signal?.removeEventListener("abort", onAbort)
    reader.releaseLock()
  }
  throwIfAborted(signal)
  const bytes = new Uint8Array(size)
  let offset = 0
  chunks.forEach(chunk => {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  })
  return new TextDecoder().decode(bytes)
}

/** Applies the translations `@webwriter/build localize` embeds in a snippet as
 * `<script type="application/json" class="snippet-localization">`. Keys are
 * `<trimmed text>#<occurrence>` over the snippet's text nodes outside MathML;
 * values map locales to translations. The script is always removed. */
export function localizeSnippet(html: string, locale: string) {
  const template = document.createElement("template")
  template.innerHTML = html
  const scripts = Array.from(template.content.querySelectorAll("script.snippet-localization"))
  if(!scripts.length) return html
  let translations: unknown = null
  try { translations = JSON.parse(scripts[0].textContent ?? "null") }
  catch { /* A malformed localization leaves the snippet untranslated. */ }
  scripts.forEach(script => script.remove())
  if(isRecord(translations)) {
    const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT)
    const texts: Text[] = []
    while(walker.nextNode()) texts.push(walker.currentNode as Text)
    const counts = new Map<string, number>()
    for(const node of texts) {
      if(node.parentElement?.closest("math")) continue
      const value = node.data.trim()
      if(!value) continue
      const count = (counts.get(value) ?? 0) + 1
      counts.set(value, count)
      const entry = translations[`${value}#${count}`]
      const translation = isRecord(entry) ? localizedText(entry, locale) : undefined
      // A replacer function keeps "$&" and similar sequences literal.
      if(translation) node.data = node.data.replace(value, () => translation)
    }
  }
  return template.innerHTML
}

/** Removes active content before a package-provided snippet enters authored DOM. */
export function sanitizePackageSnippet(html: string, maximumLength = 50_000_000) {
  if(html.length > maximumLength) throw new RangeError("The package snippet is too large to insert safely")
  const template = document.createElement("template")
  template.innerHTML = html
  stripActiveContent(template.content, {allowIframes: true, unwrapUnsupportedElements: true})
  return template.innerHTML
}

/** Updates previously stored inferred widget labels while preserving explicit
 * labels and the package's resolved resources. */
export function refreshPackageLabels(pkg: WebWriterPackage, locale: string) {
  return {...pkg, members: pkg.members.map(member => {
    if(member.kind !== "widget" || member.label !== titleCase(member.exportName)) return member
    const key = configKey(member.exportName)
    const config = member.editingConfig ?? pkg.editingConfig?.[key] ?? pkg.manifest?.editingConfig?.[key]
    if(localizedText(config?.label, locale) !== undefined) return member
    return {...member, label: widgetNameLabel(member.tagName ?? key.split("/").at(-1)!)}
  })}
}

export function personLabel(person: PersonMetadata | undefined) {
  if(typeof person === "string") return person.trim() || undefined
  if(!person) return
  return person.name?.trim() || person.username?.trim() || person.email?.trim()
}

export function repositoryUrl(repository: WebWriterPackageManifest["repository"]) {
  if(typeof repository === "string") return repository
  return repository?.url
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

export const isLocalizedText = (value: unknown): value is LocalizedText =>
  typeof value === "string" || isRecord(value) && Object.values(value).every(text => typeof text === "string")

/** One resolved member with the package-relative files it loads. */
export type PackageMemberSource = {
  member: PackageMember
  /** Files that must exist for the member to work. */
  requiredPaths: string[]
  /** Stylesheet inferred from a wildcard export; it may be absent. */
  inferredStylePath?: string
  /** Optional member icon. Its absence never makes a member unusable. */
  iconPath?: string
  layoutPreviewPath?: string
}

export type PackageContents = {
  members: PackageMemberSource[]
  migrationPath?: string
  tests: Array<{name: string, scriptPath: string, inferredStylePath?: string}>
}

/** Reads the members of a manifest's `exports`. Widget exports are grouped by
 * tag name, so a package may publish one wildcard export (`./widgets/x.*`) or
 * separate script and stylesheet exports (`./widgets/x.js`, `./widgets/x.css`). */
export function packageContents(
  manifest: WebWriterPackageManifest,
  editingConfig: PackageEditingConfig,
  urlFor: (path: string) => string,
  iconUrl: string | undefined,
  locale: string,
): PackageContents {
  const members: PackageMemberSource[] = []
  const widgets = new Map<string, {source: PackageMemberSource, scriptPath?: string, stylePath?: string, inferredStylePath?: string}>()
  const tests = new Map<string, PackageContents["tests"][number]>()
  let migrationPath: string | undefined
  for(const [exportName, exportTarget] of Object.entries(manifest.exports ?? {})) {
    if(isWidgetIconExport(exportName)) continue
    const target = resolvePackageExport(exportTarget)
    if(!target) continue
    const key = configKey(exportName)
    if(exportName === "./migrate.js") {
      migrationPath = normalizePath(target)
      continue
    }
    const wildcard = target.endsWith(".*")
    const scriptTarget = packageScriptPath(target)
    const scriptPath = scriptTarget && normalizePath(scriptTarget)
    const stylePath = wildcard ? normalizePath(target.slice(0, -1) + "css") : /\.css$/i.test(target) ? normalizePath(target) : undefined
    if(exportName.startsWith("./tests/")) {
      if(!scriptPath) continue
      const name = key.slice("./tests/".length)
      if(!tests.has(name)) tests.set(name, {name, scriptPath, ...(wildcard ? {inferredStylePath: stylePath} : {})})
      continue
    }
    const isWidget = exportName.startsWith("./widgets/")
    const isSnippet = exportName.startsWith("./snippets/")
    if(!isWidget && !isSnippet) continue
    const config = editingConfig[key] ?? {}
    const tagName = key.split("/").at(-1)!
    const iconTag = isWidget ? tagName : config.iconWidget
    const iconPath = typeof iconTag === "string" ? packageSvgPath(manifest, webWriterPackageExportName("widget-icon", iconTag)) : undefined
    const layoutPreviewPath = isPackageLayout(config.layout) && config.layout.preview
      ? packageSvgPath(manifest, config.layout.preview) : undefined
    const base = {
      id: `${manifest.name}@${manifest.version}:${key}`,
      packageName: manifest.name,
      packageVersion: manifest.version,
      exportName,
      label: localizedText(config.label, locale) ?? (isWidget ? widgetNameLabel(tagName) : titleCase(key)),
      description: localizedText(config.description, locale),
      insertable: config.uninsertable !== true,
      iconUrl: iconPath ? urlFor(iconPath) : iconUrl,
      ...(layoutPreviewPath ? {layoutPreviewUrl: urlFor(layoutPreviewPath)} : {}),
      editingConfig: config,
    }
    if(isSnippet) {
      const path = normalizePath(target)
      members.push({member: {...base, kind: "snippet", htmlUrl: urlFor(path)}, requiredPaths: [path], iconPath, layoutPreviewPath})
      continue
    }
    let widget = widgets.get(key)
    if(!widget) {
      widget = {source: {member: {...base, kind: "widget", tagName}, requiredPaths: [], iconPath, layoutPreviewPath}}
      widgets.set(key, widget)
      members.push(widget.source)
    }
    if(scriptPath && !widget.scriptPath) widget.scriptPath = scriptPath
    if(stylePath && wildcard) widget.inferredStylePath ??= stylePath
    else if(stylePath) widget.stylePath ??= stylePath
  }
  for(const {source, scriptPath, stylePath, inferredStylePath} of widgets.values()) {
    if(scriptPath) {
      source.member.scriptUrl = urlFor(scriptPath)
      source.requiredPaths.push(scriptPath)
    }
    if(stylePath) {
      source.member.styleUrl = urlFor(stylePath)
      source.requiredPaths.push(stylePath)
    }
    else if(inferredStylePath) {
      source.member.styleUrl = urlFor(inferredStylePath)
      source.inferredStylePath = inferredStylePath
    }
  }
  return {members, ...(migrationPath ? {migrationPath} : {}), tests: [...tests.values()]}
}

/** Read only snippets that could use one of the package's per-widget icons.
 * The loader has already resolved explicit overrides, including their fallback. */
export async function inferSnippetIcons(
  manifest: WebWriterPackageManifest,
  contents: PackageContents,
  urlFor: (path: string) => string,
  read: (source: PackageMemberSource) => Promise<string>,
) {
  const icons = new Map<string, string>()
  for(const name of Object.keys(manifest.exports ?? {})) {
    if(!isWidgetIconExport(name)) continue
    const path = packageSvgPath(manifest, name)
    if(path) icons.set(name.slice(widgetExportPrefix.length, -widgetIconSuffix.length), path)
  }
  if(!icons.size || typeof document === "undefined") return
  await Promise.all(contents.members.map(async source => {
    const {member} = source
    if(member.kind !== "snippet" || member.editingConfig?.iconWidget !== undefined) return
    const html = await read(source).catch(() => undefined)
    if(!html) return
    const template = document.createElement("template")
    template.innerHTML = html
    const fragment = template.content
    const root = fragment.firstElementChild
    if(!root || root.nextElementSibling) return
    if(Array.from(fragment.childNodes).some(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim())) return
    const path = icons.get(root.localName)
    if(path) {
      source.iconPath = path
      member.iconUrl = urlFor(path)
    }
  }))
}

function summaryPackage(summary: NpmSearchPackage): WebWriterPackage {
  const authors = [summary.publisher, ...(summary.maintainers ?? [])]
    .map(personLabel)
    .filter((value): value is string => Boolean(value))
  return {
    name: summary.name,
    version: summary.version,
    label: packageNameLabel(summary.name),
    description: summary.description,
    authors: [...new Set(authors)],
    license: summary.license,
    keywords: summary.keywords ?? [],
    links: {...summary.links},
    members: [],
    scripts: [],
    styles: [],
  }
}

export class WebWriterPackageRegistry {
  private readonly packageCache = new Map<string, Promise<WebWriterPackage>>()
  private readonly snippetCache = new Map<string, Promise<string>>()
  private readonly elementsManifestCache = new Map<string, Promise<unknown>>()
  private readonly documentationCache = new Map<string, {path: string, markdown: string}>()

  constructor(
    private readonly fetcher: typeof fetch = globalThis.fetch.bind(globalThis),
    private readonly locale = globalThis.document?.documentElement.lang || globalThis.navigator?.language || "en",
  ) {}

  /** Discovers published WebWriter packages through npm search. */
  async search({includeDeprecation = false} = {}) {
    const summariesByName = new Map<string, WebWriterPackage>()
    let from = 0
    let total: number | undefined
    while(total === undefined || from < total) {
      const url = new URL(NPM_SEARCH_ENDPOINT)
      url.searchParams.set("text", WEBWRITER_PACKAGE_QUERY)
      url.searchParams.set("size", "250")
      url.searchParams.set("from", String(from))
      const response = await this.fetcher(url, {cache: "no-cache"})
      if(!response.ok) throw new Error(`npm package search failed (${response.status})`)
      const result = await response.json() as NpmSearchResponse
      const objects = result.objects ?? []
      if(!objects.length) break
      total = typeof result.total === "number" ? result.total : total
      for(const pkg of objects.flatMap(object => object.package ? [object.package] : [])) {
        if(!pkg.keywords?.includes("webwriter-widget")) continue
        if(!pkg.name.startsWith("@webwriter/")) continue
        if(!summariesByName.has(pkg.name)) summariesByName.set(pkg.name, summaryPackage(pkg))
      }
      from += objects.length
      if(total === undefined && objects.length < 250) break
    }
    const summaries = [...summariesByName.values()]

    return Promise.all(summaries.map(async summary => {
      const request = this.getPackage(summary).catch(() => summary)
      if(!includeDeprecation) return request
      const [pkg, release] = await Promise.all([request, this.publishedPackageManifest(summary.name, summary.version).catch(() => undefined)])
      const deprecated = release?.deprecated
      return deprecated ? {...pkg, deprecated} : pkg
    }))
  }

  async publishedPackageManifest(name: string, version: string) {
    const response = await fetchWithin(this.fetcher, packageManifestUrl(name, version), {cache: "no-cache"}, NPM_FILE_TIMEOUT_MS)
    if(!response.ok) throw new Error(`Package metadata failed (${response.status})`)
    const manifest = await response.json() as NpmRegistryManifest
    if(manifest.name !== name || manifest.version !== version) throw new Error(`Invalid package metadata for ${name}@${version}`)
    const deprecated = typeof manifest.deprecated === "string" ? manifest.deprecated.trim() || undefined : undefined
    return {...manifest, deprecated}
  }

  async latestCompatibleVersion(name: string, version: string) {
    const versions = await npmPublishedVersions(name, this.fetcher)
    return versions.reduce((latest, candidate) => packageUpdateKind(latest, candidate) === "compatible"
      ? candidate : latest, version)
  }

  async getPackageForRange(name: string, range: string) {
    const version = maxSatisfying(await npmPublishedVersions(name, this.fetcher), range)
    if(!version) throw new Error(`No published version of ${name} matches ${range}`)
    const pkg = await this.getPackage({name, version})
    if(pkg.name !== name || pkg.version !== version) throw new Error(`Invalid package metadata for ${name}@${version}`)
    return pkg
  }

  /** Fetch a directly linked package without waiting for catalog search. */
  async getLatestPackage(name: string, {excludeDeprecated = false} = {}) {
    const response = await this.fetcher(packageManifestUrl(name, "latest"), {cache: "no-cache"})
    if(!response.ok) throw new Error(`Package metadata failed (${response.status})`)
    const manifest = await response.json() as NpmRegistryManifest
    if(manifest.name !== name || typeof manifest.version !== "string") throw new Error("Invalid package metadata")
    if(excludeDeprecated && manifest.deprecated) return null
    return this.getPackage({name, version: manifest.version, description: manifest.description,
      license: manifest.license, keywords: manifest.keywords,
      authors: [manifest.author, ...(manifest.contributors ?? [])].map(personLabel).filter((author): author is string => !!author)})
  }

  getPackage(summary: Pick<WebWriterPackage, "name" | "version"> & Partial<WebWriterPackage>) {
    const key = `${summary.name}@${summary.version}`
    let request = this.packageCache.get(key)
    if(!request) {
      request = this.fetchPackage(summary)
      this.packageCache.set(key, request)
      request.catch(() => this.packageCache.delete(key))
    }
    return request
  }

  /** Reads a bounded excerpt from the exact published package version. */
  async readPackageReadme(
    summary: Pick<WebWriterPackage, "name" | "version">,
    options: PackageDocumentationReadOptions = {},
  ): Promise<PackageDocumentationResult> {
    const packageName = summary.name
    const version = summary.version
    if(typeof packageName !== "string" || !packageName || typeof version !== "string" || !version) {
      throw new TypeError("A package name and exact version are required")
    }
    throwIfAborted(options.signal)
    const key = `${packageName}@${version}`
    let documentation = this.documentationCache.get(key)
    try {
      if(!documentation) {
        documentation = await this.fetchPackageReadme(packageName, version, options.signal) ?? undefined
        if(documentation) this.documentationCache.set(key, documentation)
      }
      if(!documentation) return {
        source: "published",
        packageName,
        version,
        status: "unavailable",
        reason: "not-found",
        message: "This published package does not contain a README file.",
      }
      return {
        source: "published",
        packageName,
        version,
        status: "available",
        path: documentation.path,
        ...packageDocumentationExcerpt(documentation.markdown, options),
      }
    }
    catch(error) {
      if(options.signal?.aborted || error instanceof DOMException && error.name === "AbortError") throw error
      if(error instanceof TypeError || error instanceof RangeError && !(error instanceof PackageDocumentationTooLargeError)) throw error
      const tooLarge = error instanceof PackageDocumentationTooLargeError
      return {
        source: "published",
        packageName,
        version,
        status: "unavailable",
        reason: tooLarge ? "too-large" : "fetch-failed",
        message: tooLarge
          ? error.message
          : `Package documentation could not be fetched: ${error instanceof Error ? error.message : String(error)}`,
      }
    }
  }

  /** The parsed custom elements manifest of an exact package version, or
   * undefined for a package without one. */
  async readCustomElementsManifest(pkg: Pick<WebWriterPackage, "name" | "version" | "manifest">, signal?: AbortSignal) {
    const path = customElementsManifestPath(pkg.manifest)
    if(!path) return undefined
    const url = packageCdnUrl(pkg.name, pkg.version, path)
    let request = this.elementsManifestCache.get(url)
    if(!request) {
      request = fetchNpmFile(url, {}, this.fetcher).then(async response => {
        if(response.status === 404) return undefined
        if(!response.ok) throw new Error(`Custom elements manifest download failed (${response.status})`)
        return JSON.parse(await boundedResponseText(response, CUSTOM_ELEMENTS_MANIFEST_MAX_BYTES)) as unknown
      })
      this.elementsManifestCache.set(url, request)
      request.catch(() => this.elementsManifestCache.delete(url))
    }
    const manifest = await request
    throwIfAborted(signal)
    return manifest
  }

  /** Downloads a snippet, translated to `locale` (the document language). */
  async fetchSnippet(member: PackageMember, locale = this.locale) {
    if(member.kind !== "snippet" || !member.htmlUrl) throw new TypeError("The package member is not a snippet")
    const key = `${locale}\n${member.htmlUrl}`
    let request = this.snippetCache.get(key)
    if(!request) {
      request = fetchNpmFile(member.htmlUrl, {}, this.fetcher).then(response => {
        if(!response.ok) throw new Error(`Snippet download failed (${response.status})`)
        return response.text().then(html => sanitizePackageSnippet(localizeSnippet(html, locale)))
      })
      this.snippetCache.set(key, request)
      request.catch(() => this.snippetCache.delete(key))
    }
    return request
  }

  private async fetchPackageFiles(name: string, version: string, signal?: AbortSignal) {
    const packageName = name.split("/").map((segment, index) => index === 0 ? segment : encodeURIComponent(segment)).join("/")
    try {
      const url = JSDELIVR_PACKAGE_FILES_ENDPOINT + "/npm/" + packageName + "@" + encodeURIComponent(version) + "/flat"
      const response = signal ? await this.fetcher(url, {signal}) : await this.fetcher(url)
      if(!response.ok) return
      const result = JSON.parse(await boundedResponseText(response, PACKAGE_DOCUMENTATION_MAX_BYTES, signal)) as unknown
      if(!isRecord(result) || !Array.isArray(result.files) || !result.files.every(file => (
        isRecord(file) && typeof file.name === "string"
      ))) return
      return new Set(result.files.map(file => packageListingPath((file as {name: string}).name)))
    }
    catch(error) {
      if(signal?.aborted || error instanceof DOMException && error.name === "AbortError") throw error
      // The listing is advisory. Keep inferred assets when it is unavailable.
    }
  }

  private async fetchPackageReadme(name: string, version: string, signal?: AbortSignal) {
    const response = signal
      ? await this.fetcher(packageManifestUrl(name, version), {signal})
      : await this.fetcher(packageManifestUrl(name, version))
    if(response.status === 404) return null
    if(!response.ok) throw new Error(`Package metadata failed (${response.status})`)
    const manifest = JSON.parse(await boundedResponseText(response, PACKAGE_DOCUMENTATION_MAX_BYTES, signal)) as WebWriterPackageManifest & {
      readme?: unknown
      readmeFilename?: unknown
    }
    if(typeof manifest.readme === "string" && manifest.readme) {
      const metadataPath = typeof manifest.readmeFilename === "string"
        ? packageListingPath(manifest.readmeFilename).trim()
        : ""
      const path = /^(?:readme(?:\.md|\.markdown|\.txt))$/i.test(metadataPath) ? metadataPath : "README.md"
      return {
        path,
        markdown: manifest.readme,
      }
    }

    const files = await this.fetchPackageFiles(name, version, signal)
    for(const path of readmePathCandidates(files)) {
      throwIfAborted(signal)
      const readmeResponse = await fetchNpmFile(packageCdnUrl(name, version, path), signal ? {signal} : {}, this.fetcher)
      if(readmeResponse.status === 404) continue
      if(!readmeResponse.ok) throw new Error(`Package documentation failed (${readmeResponse.status})`)
      return {path, markdown: await boundedResponseText(readmeResponse, PACKAGE_DOCUMENTATION_MAX_BYTES, signal)}
    }
    return null
  }

  private async fetchPackage(summary: Pick<WebWriterPackage, "name" | "version"> & Partial<WebWriterPackage>) {
    // Registry metadata can reorder exports; the published file defines member order.
    const manifestUrl = packageCdnUrl(summary.name, summary.version, "package.json")
    const response = await fetchNpmFile(manifestUrl, {}, this.fetcher)
    if(!response.ok) throw new Error(`Package metadata failed (${response.status})`)
    const manifest = await response.json() as WebWriterPackageManifest
    const exports = manifest.exports ?? {}

    const resolveNamedExport = (name: string) => resolvePackageExport(exports[name])
    const iconPath = resolveNamedExport("./icon")
    const iconUrl = iconPath ? packageCdnUrl(manifest.name, manifest.version, iconPath) : undefined
    const editingConfigPath = resolveNamedExport("./editing-config.json")
    const externalEditingConfigRequest = (async() => {
      if(!editingConfigPath) return
      try {
        const configResponse = await fetchNpmFile(packageCdnUrl(manifest.name, manifest.version, editingConfigPath), {}, this.fetcher)
        if(configResponse.ok) return await configResponse.json() as PackageEditingConfig
      }
      catch {
        // Inline config and export-derived labels remain usable offline.
      }
    })()
    const hasWildcardWidget = Object.entries(exports).some(([exportName, exportTarget]) => (
      exportName.startsWith(widgetExportPrefix) && !isWidgetIconExport(exportName) && resolvePackageExport(exportTarget)?.endsWith(".*")
    ))
    const packageFilesRequest = hasWildcardWidget
      ? this.fetchPackageFiles(manifest.name, manifest.version)
      : Promise.resolve<Set<string> | undefined>(undefined)
    const [externalEditingConfig, packageFiles, elements] = await Promise.all([
      externalEditingConfigRequest,
      packageFilesRequest,
      this.readCustomElementsManifest({name: manifest.name, version: manifest.version, manifest}).catch(() => undefined),
    ])
    const editingConfig = mergeEditingConfig(externalEditingConfig, manifest.editingConfig)
    const urlFor = (path: string) => packageCdnUrl(manifest.name, manifest.version, path)
    const contents = packageContents(manifest, editingConfig, urlFor, iconUrl, this.locale)
    await inferSnippetIcons(manifest, contents, urlFor, ({member}) => this.fetchSnippet(member))
    const members = contents.members.map(({member}) => member)
    const inferredStylePaths = new Map(contents.members.flatMap(({member, inferredStylePath}) => (
      member.styleUrl && inferredStylePath ? [[member.styleUrl, packageListingPath(inferredStylePath)] as const] : []
    )))
    const globalConfig = editingConfig["."] ?? {}
    const manifestAuthors = [manifest.author, ...(manifest.contributors ?? [])]
      .map(personLabel)
      .filter((value): value is string => Boolean(value))
    const fallbackAuthors = summary.authors ?? []

    return {
      name: manifest.name,
      version: manifest.version,
      label: localizedText(globalConfig.label, this.locale) ?? summary.label ?? packageNameLabel(manifest.name),
      description: localizedText(globalConfig.description, this.locale) ?? manifest.description ?? summary.description,
      iconUrl,
      authors: [...new Set(manifestAuthors.length ? manifestAuthors : fallbackAuthors)],
      license: manifest.license ?? summary.license,
      keywords: packageKeywords({...manifest, keywords: manifest.keywords ?? summary.keywords}, editingConfig, elements),
      links: {
        ...summary.links,
        homepage: manifest.homepage ?? summary.links?.homepage,
        repository: repositoryUrl(manifest.repository) ?? summary.links?.repository,
        bugs: repositoryUrl(manifest.bugs) ?? summary.links?.bugs,
        npm: summary.links?.npm ?? `https://www.npmjs.com/package/${manifest.name}`,
      },
      members,
      scripts: [...new Set(members.flatMap(member => member.scriptUrl ? [member.scriptUrl] : []))],
      styles: [...new Set(members.flatMap(member => member.styleUrl ? [member.styleUrl] : []))]
        .filter(style => !packageFiles || !inferredStylePaths.has(style) || packageFiles.has(inferredStylePaths.get(style)!)),
      ...(contents.migrationPath ? {migrationUrl: urlFor(contents.migrationPath)} : {}),
      ...(contents.tests.length ? {tests: contents.tests.map(test => ({
        name: test.name,
        scriptUrl: urlFor(test.scriptPath),
        ...(test.inferredStylePath ? {styleUrl: urlFor(test.inferredStylePath)} : {}),
      }))} : {}),
      editingConfig,
      manifest: {...manifest},
    } satisfies WebWriterPackage
  }
}
