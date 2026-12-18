import {isEditableSlotList, isExcludedDescendantList, isWidgetNameList, widgetDefinitionErrors} from "./schema"
import {isRecord} from "./widget-options"
import {localPackagePreviewUrls} from "./package-preview"
import {
  CUSTOM_ELEMENTS_MANIFEST_MAX_BYTES,
  customElementsManifestPath,
  editingConfigKey,
  inferSnippetIcons,
  isCompatibleSnippetsConfig,
  isLocalizedText,
  isPackageName,
  isPackageLayout,
  isPresentationByParent,
  parsePackageWidgetReference,
  localizedText,
  localizeSnippet,
  mergeEditingConfig,
  PACKAGE_DOCUMENTATION_MAX_BYTES,
  PackageDocumentationTooLargeError,
  packageContents,
  packageDocumentationExcerpt,
  packageEditingConfigOptions,
  packageKeywords,
  packageOptionalDependencyRange,
  packageNameLabel,
  personLabel,
  repositoryUrl,
  resolvePackageExport,
  sanitizePackageSnippet,
  webWriterPackageExportName,
  type PackageContents,
  type PackageEditingConfig,
  type PackageDocumentationReadOptions,
  type PackageDocumentationResult,
  type PackageMember,
  type WebWriterPackage,
  type WebWriterPackageManifest,
} from "./packages"

export type LocalPackageFile = {text(): Promise<string>, size?: number}
export type LocalPackageDirectory = {
  getFileHandle(name: string): Promise<{getFile(): Promise<LocalPackageFile>}>
  getDirectoryHandle?: (name: string) => Promise<LocalPackageDirectory>
}

export type LocalResourceUrlBuilder = (path: string) => string

export type LocalPackageWarningCode =
  | "missing-bundle"
  | "missing-export"
  | "invalid-export"
  | "editing-config-unavailable"
  | "invalid-editing-config"
  | "unknown-editing-option"
  | "invalid-editing-option"
  | "unmatched-editing-config"
  | "invalid-widget"
  | "undefined-widget"
  | "unreflected-property"

export type LocalPackageWarning = {
  code: LocalPackageWarningCode
  path?: string
  message: string
}

export type LocalPackageLoadResult = {
  package: WebWriterPackage
  warnings: LocalPackageWarning[]
}

export type LocalPackageDocumentationReadOptions = PackageDocumentationReadOptions & {
  packageName: string
  version: string
  localRevision?: number
}

export const localPackageMetadataFields = new Set([
  "name", "version", "description", "license", "keywords", "author", "contributors",
  "customElements", "editingConfig",
])

export type LocalPackageMetadataUpdate = {remove: true} | {remove: false, value: unknown}

export class LocalPackageError extends Error {
  constructor(public readonly code: "missing-manifest" | "invalid-manifest" | "manifest-read-failed", message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = "LocalPackageError"
  }
}

const isPermissionError = (error: unknown) => Boolean(error && typeof error === "object" && "name" in error
  && ((error as {name?: unknown}).name === "NotAllowedError" || (error as {name?: unknown}).name === "SecurityError"))

const isMissingFileError = (error: unknown) => Boolean(error && typeof error === "object" && "name" in error
  && (error as {name?: unknown}).name === "NotFoundError")
  || error instanceof Error && /^Missing\s/.test(error.message)

/** Files whose metadata is sufficient for the polling fallback to notice a
 * manifest update, a first build, or a rebuilt package member. */
export function localPackageWatchPaths(manifest: WebWriterPackageManifest | undefined) {
  const paths = ["package.json"]
  const elements = customElementsManifestPath(manifest)
  if(elements) paths.push(elements)
  for(const target of Object.values(manifest?.exports ?? {})) {
    const resolved = resolvePackageExport(target)
    if(!resolved) continue
    if(resolved.endsWith(".*")) {
      paths.push(resolved.slice(0, -1) + "js", resolved.slice(0, -1) + "css")
    }
    else paths.push(resolved)
  }
  return [...new Set(paths.flatMap(path => {
    try { return [normalizePath(path)] }
    catch { return [] }
  }))]
}

type LocalPackageOptions = {
  urlFor: LocalResourceUrlBuilder
  locale?: string
}

const scopedPackageNamePattern = /^@[^/\s]+\/[^/\s]+$/
const semverPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
/** Normalizes a package-relative path and rejects traversal or URL-like paths. */
export function normalizeLocalPackagePath(value: string) {
  if(typeof value !== "string" || !value) throw new TypeError("The package path must be a non-empty string")
  const path = value.replaceAll("\\", "/").replace(/^(?:\.\/)+/, "")
  if(path.startsWith("/") || /^[A-Za-z]:/.test(path)) throw new TypeError(`Invalid absolute package path '${value}'`)
  const parts = path.split("/").filter(Boolean)
  if(!parts.length || parts.some(part => part === "." || part === "..")) {
    throw new TypeError(`Invalid package path '${value}'`)
  }
  return parts.join("/")
}

const normalizePath = normalizeLocalPackagePath

/** Validates a package export target, including nested conditional exports. */
export function isLocalPackageExportTarget(value: unknown): boolean {
  if(typeof value === "string") {
    try { normalizeLocalPackagePath(value); return true }
    catch { return false }
  }
  return isRecord(value)
    && Object.keys(value).length > 0
    && Object.values(value).every(isLocalPackageExportTarget)
}

export const optionalPackageMetadata = (value: string): LocalPackageMetadataUpdate => value.trim()
  ? {remove: false, value}
  : {remove: true}

export function parsePackageMetadataJSON(field: string, value: string) {
  try { return JSON.parse(value) as unknown }
  catch { throw new Error(`${field} must be valid JSON`) }
}

export const isPersonMetadata = (value: unknown) => typeof value === "string" || isRecord(value)
  && Object.values(value).every(part => typeof part === "string")

export function parsePackagePerson(label: string, value: string) {
  const trimmed = value.trim()
  const person = trimmed.startsWith("{") ? parsePackageMetadataJSON(label, trimmed) : trimmed
  if(!isPersonMetadata(person)) throw new Error(`${label} must be a name or a JSON person object`)
  return person
}

export const parseLocalPackageMetadata = (field: string, value: string): LocalPackageMetadataUpdate => {
  if(field === "customElements") {
    if(!value.trim()) return {remove: true}
    normalizeLocalPackagePath(value.trim())
    return {remove: false, value: value.trim()}
  }
  if(field === "description" || field === "license") return optionalPackageMetadata(value)
  if(field === "keywords") {
    const keywords = [...new Set(value.split(/\r?\n|,/).map(keyword => keyword.trim()).filter(Boolean))]
    if(!keywords.includes("webwriter-widget")) throw new Error("Keywords must include webwriter-widget")
    return {remove: false, value: keywords}
  }
  if(field === "author") {
    if(!value.trim()) return {remove: true}
    return {remove: false, value: parsePackagePerson("Author", value)}
  }
  if(field === "contributors") {
    if(!value.trim()) return {remove: true}
    const contributors = parsePackageMetadataJSON("Contributors", value)
    if(!Array.isArray(contributors) || !contributors.every(isPersonMetadata)) {
      throw new Error("Contributors must be a JSON array of names or person objects")
    }
    return {remove: false, value: contributors}
  }
  if(field === "editingConfig") {
    if(!value.trim()) return {remove: true}
    const editingConfig = parsePackageMetadataJSON("Editing config", value)
    if(!isRecord(editingConfig)) throw new Error("Editing config must be a JSON object")
    return {remove: false, value: editingConfig}
  }
  return {remove: false, value}
}

const localReadmeCandidates = ["README.md", "readme.md", "README.markdown", "readme.markdown", "README.txt"]

const localAbortReason = (signal: AbortSignal | undefined) => signal?.reason
  ?? new DOMException("The operation was aborted", "AbortError")

const localThrowIfAborted = (signal: AbortSignal | undefined) => {
  if(signal?.aborted) throw localAbortReason(signal)
}

const isManifest = (value: unknown): value is WebWriterPackageManifest => {
  if(!value || typeof value !== "object") return false
  const manifest = value as Partial<WebWriterPackageManifest>
  const validExports = manifest.exports === undefined || (
    typeof manifest.exports === "object" && manifest.exports !== null && !Array.isArray(manifest.exports)
    && Object.entries(manifest.exports).every(([name, target]) => name.startsWith(".") && isLocalPackageExportTarget(target))
  )
  return typeof manifest.name === "string" && manifest.name.length > 0
    && typeof manifest.version === "string" && manifest.version.length > 0
    && validExports
    && (manifest.keywords === undefined || Array.isArray(manifest.keywords) && manifest.keywords.every(keyword => typeof keyword === "string"))
    && (manifest.contributors === undefined || Array.isArray(manifest.contributors))
    && (manifest.editingConfig === undefined || typeof manifest.editingConfig === "object" && manifest.editingConfig !== null && !Array.isArray(manifest.editingConfig))
}

/** Reads a package-relative file from a directory handle, including paths
 * whose intermediate components are file-like handles in browser shims. */
export async function readLocalPackageFile(directory: LocalPackageDirectory, path: string): Promise<LocalPackageFile> {
  const parts = normalizePath(path).split("/").filter(Boolean)
  if(!parts.length) throw new Error("The package path is empty")
  let current: LocalPackageDirectory = directory
  for(const part of parts.slice(0, -1)) {
    if(current.getDirectoryHandle) {
      try { current = await current.getDirectoryHandle(part) }
      catch { current = await current.getFileHandle(part) as unknown as LocalPackageDirectory }
    }
    else current = await current.getFileHandle(part) as unknown as LocalPackageDirectory
  }
  return (await current.getFileHandle(parts.at(-1)!)).getFile()
}

export async function readLocalCustomElementsManifest(directory: LocalPackageDirectory, manifest?: WebWriterPackageManifest) {
  const path = customElementsManifestPath(manifest)
  if(!path) return undefined
  const file = await readLocalPackageFile(directory, path)
  if(typeof file.size === "number" && file.size > CUSTOM_ELEMENTS_MANIFEST_MAX_BYTES) throw new RangeError("The custom elements manifest is too large")
  return JSON.parse(await file.text()) as unknown
}

/** Reads only conventional root README filenames from an already-granted
 * package directory. The filename is intentionally not caller-controlled. */
export async function readLocalPackageReadme(
  directory: LocalPackageDirectory,
  options: LocalPackageDocumentationReadOptions,
): Promise<PackageDocumentationResult> {
  localThrowIfAborted(options.signal)
  let lastError: unknown
  for(const path of localReadmeCandidates) {
    try {
      const file = await readLocalPackageFile(directory, path)
      if(typeof file.size === "number" && file.size > PACKAGE_DOCUMENTATION_MAX_BYTES) {
        return {
          source: "local",
          packageName: options.packageName,
          version: options.version,
          ...(options.localRevision === undefined ? {} : {localRevision: options.localRevision}),
          status: "unavailable",
          reason: "too-large",
          message: `Package documentation exceeds the ${PACKAGE_DOCUMENTATION_MAX_BYTES}-byte limit.`,
          path,
        }
      }
      const markdown = await file.text()
      localThrowIfAborted(options.signal)
      return {
        source: "local",
        packageName: options.packageName,
        version: options.version,
        ...(options.localRevision === undefined ? {} : {localRevision: options.localRevision}),
        status: "available",
        path,
        ...packageDocumentationExcerpt(markdown, options),
      }
    }
    catch(error) {
      if(options.signal?.aborted || error instanceof DOMException && error.name === "AbortError") throw error
      if(error instanceof PackageDocumentationTooLargeError) {
        return {
          source: "local",
          packageName: options.packageName,
          version: options.version,
          ...(options.localRevision === undefined ? {} : {localRevision: options.localRevision}),
          status: "unavailable",
          reason: "too-large",
          message: error.message,
          path,
        }
      }
      if(error instanceof TypeError || error instanceof RangeError) throw error
      if(isPermissionError(error)) {
        return {
          source: "local",
          packageName: options.packageName,
          version: options.version,
          ...(options.localRevision === undefined ? {} : {localRevision: options.localRevision}),
          status: "unavailable",
          reason: "read-failed",
          message: `Package documentation could not be read: ${error instanceof Error ? error.message : String(error)}`,
          path,
        }
      }
      if(!isMissingFileError(error)) lastError = error
    }
  }
  return {
    source: "local",
    packageName: options.packageName,
    version: options.version,
    ...(options.localRevision === undefined ? {} : {localRevision: options.localRevision}),
    status: "unavailable",
    reason: lastError ? "read-failed" : "not-found",
    message: lastError
      ? `Package documentation could not be read: ${lastError instanceof Error ? lastError.message : String(lastError)}`
      : "This local package does not contain a conventional README file.",
  }
}

async function fileExists(directory: LocalPackageDirectory, path: string) {
  try {
    await readLocalPackageFile(directory, path)
    return true
  }
  catch {
    return false
  }
}

const isWidgetReferenceList = (value: unknown) =>
  Array.isArray(value) && value.every(reference => !!parsePackageWidgetReference(reference))

const optionChecks: Record<string, (value: unknown) => boolean> = {
  label: isLocalizedText,
  description: isLocalizedText,
  category: isLocalizedText,
  uninsertable: value => typeof value === "boolean",
  group: value => typeof value === "string",
  inline: value => typeof value === "boolean",
  content: value => typeof value === "string",
  excludedDescendants: isExcludedDescendantList,
  derivedAttributes: isWidgetNameList,
  structuralEditing: value => typeof value === "boolean",
  isolating: value => typeof value === "boolean",
  marks: value => typeof value === "string",
  propagateEvents: value => Array.isArray(value) && value.every(type => typeof type === "string" && type.length > 0),
  editableSlots: isEditableSlotList,
  sharedData: value => typeof value === "boolean",
  split: value => typeof value === "string" && ["block", "self", "line"].includes(value),
  layout: isPackageLayout,
  iconWidget: value => typeof value === "string" && value.length > 0,
  presentationByParent: isPresentationByParent,
  dependencies: value => Array.isArray(value) && value.every(isPackageName),
  compatibleHosts: isWidgetReferenceList,
  equivalentTo: isWidgetReferenceList,
  compatibleSnippets: isCompatibleSnippetsConfig,
}

/** Checks the editing config against the options the editor reads and the
 * package's exports, so mistakes surface in the Develop toolbox instead of
 * being silently ignored. */
export function editingConfigWarnings(editingConfig: PackageEditingConfig, contents: PackageContents, manifest?: WebWriterPackageManifest): LocalPackageWarning[] {
  const warnings: LocalPackageWarning[] = []
  const members = new Map(contents.members.map(({member}) => [editingConfigKey(member.exportName), member]))
  for(const [key, entry] of Object.entries(editingConfig)) {
    const member = members.get(key)
    if(key !== "." && !member) {
      warnings.push({code: "unmatched-editing-config", path: key, message: `Editing config '${key}' matches no widget or snippet export.`})
    }
    if(!entry || typeof entry !== "object" || Array.isArray(entry)) {
      warnings.push({code: "invalid-editing-option", path: key, message: `Editing config '${key}' must be an object.`})
      continue
    }
    for(const [option, value] of Object.entries(entry)) {
      if(!(packageEditingConfigOptions as readonly string[]).includes(option)) {
        warnings.push({code: "unknown-editing-option", path: key, message: `Editing config '${key}' has an unknown option '${option}'.`})
      }
      else if(!optionChecks[option](value)) {
        warnings.push({code: "invalid-editing-option", path: key, message: `Editing config '${key}' has an invalid value for '${option}'.`})
      }
      else if(option === "editableSlots" && (member?.kind !== "widget" || typeof entry.content !== "string" || !entry.content)) {
        warnings.push({code: "invalid-editing-option", path: key, message: `Editing config '${key}' requires a widget 'content' expression to declare 'editableSlots'.`})
      }
      else if(option === "dependencies" || option === "compatibleHosts" || option === "equivalentTo" || option === "compatibleSnippets") {
        const allowed = option === "dependencies" ? member?.kind === "snippet"
          : option === "compatibleHosts" ? !!member : member?.kind === "widget"
        if(!allowed) {
          warnings.push({code: "invalid-editing-option", path: key, message: `Editing config '${key}' cannot declare '${option}' on this export.`})
          continue
        }
        if(!manifest || option === "compatibleSnippets") continue
        const names = option === "dependencies" ? value as string[] : (value as string[]).flatMap(reference => {
          const target = parsePackageWidgetReference(reference)
          return target && target.name !== manifest.name ? [target.name] : []
        })
        for(const name of new Set(names)) if(!packageOptionalDependencyRange(manifest, name)) {
          warnings.push({code: "invalid-editing-option", path: key, message: `Editing config '${key}' requires a version range for ${name} in optionalDependencies.`})
        }
      }
    }
  }
  const widgets = contents.members.flatMap(({member}) => member.kind === "widget" && member.tagName
    ? [{tagName: member.tagName, editingConfig: member.editingConfig ?? {}}] : [])
  // Schema validation builds DOM nodes; it is skipped outside a browser.
  if(typeof document === "undefined") return warnings
  for(const {tagName, message} of widgetDefinitionErrors(widgets)) {
    warnings.push({code: "invalid-widget", path: tagName, message: `Widget '${tagName}': ${message}`})
  }
  return warnings
}

/** Loads a package from a local directory without depending on browser globals. */
export async function loadLocalPackage(directory: LocalPackageDirectory, options: LocalPackageOptions): Promise<LocalPackageLoadResult> {
  let manifestText: string
  try {
    manifestText = await (await readLocalPackageFile(directory, "package.json")).text()
  }
  catch(error) {
    if(isPermissionError(error)) {
      throw new LocalPackageError(
        "manifest-read-failed",
        "Permission to read this package folder was denied. Select the folder again to grant access.",
        {cause: error},
      )
    }
    throw new LocalPackageError("missing-manifest", "The local package has no readable package.json", {cause: error})
  }
  let manifest: WebWriterPackageManifest
  try {
    const parsed: unknown = JSON.parse(manifestText)
    if(!isManifest(parsed)) throw new Error("name, version, and exports are invalid")
    if(!scopedPackageNamePattern.test(parsed.name)) throw new Error("name must be a scoped package name")
    if(!semverPattern.test(parsed.version)) throw new Error("version must be a SemVer version")
    manifest = parsed
  }
  catch(error) {
    throw new LocalPackageError("invalid-manifest", "The local package.json is malformed or missing name/version", {cause: error})
  }

  const locale = options.locale ?? "en"
  const warnings: LocalPackageWarning[] = []
  const exports = manifest.exports ?? {}
  const resolve = (name: string) => resolvePackageExport(exports[name])
  const iconPath = resolve("./icon")
  const iconUrl = iconPath ? options.urlFor(normalizePath(iconPath)) : undefined
  let externalConfig: PackageEditingConfig | undefined
  const configPath = resolve("./editing-config.json")
  if(configPath) {
    try {
      const configText = await (await readLocalPackageFile(directory, configPath)).text()
      const parsed: unknown = JSON.parse(configText)
      if(parsed && typeof parsed === "object" && !Array.isArray(parsed)) externalConfig = parsed as PackageEditingConfig
      else warnings.push({code: "invalid-editing-config", path: configPath, message: "The editing-config.json is not an object; inline config was used."})
    }
    catch(error) {
      warnings.push({code: "editing-config-unavailable", path: configPath, message: `Optional editing config could not be read: ${error instanceof Error ? error.message : String(error)}`})
    }
  }
  const editingConfig = mergeEditingConfig(externalConfig, manifest.editingConfig)
  const urlFor = (path: string) => options.urlFor(normalizePath(path))
  const contents = packageContents(manifest, editingConfig, urlFor, iconUrl, locale)
  const elements = await readLocalCustomElementsManifest(directory, manifest).catch(() => undefined)
  await inferSnippetIcons(manifest, contents, urlFor, async ({requiredPaths}) => {
    const file = await readLocalPackageFile(directory, requiredPaths[0])
    return sanitizePackageSnippet(localizeSnippet(await file.text(), locale))
  })
  const previewUrls = localPackagePreviewUrls(manifest, urlFor)
  warnings.push(...editingConfigWarnings(editingConfig, contents, manifest))
  const members: PackageMember[] = []
  for(const {member, requiredPaths, inferredStylePath, iconPath, layoutPreviewPath} of contents.members) {
    const available = await Promise.all(requiredPaths.map(path => fileExists(directory, path)))
    const missing = requiredPaths.filter((_, index) => !available[index])
    if(missing.length) {
      missing.forEach(path => warnings.push({code: "missing-export", path, message: `Configured package export is missing: ${path}`}))
      continue
    }
    if(inferredStylePath && !await fileExists(directory, inferredStylePath)) member.styleUrl = undefined
    if(iconPath && !await fileExists(directory, iconPath)) {
      member.iconUrl = iconUrl
      warnings.push({code: "missing-export", path: iconPath, message: `Member icon is missing: ${iconPath}`})
    }
    else if(!iconPath && member.kind === "widget" && member.tagName) {
      const name = webWriterPackageExportName("widget-icon", member.tagName)
      if(Object.hasOwn(exports, name)) warnings.push({code: "invalid-export", path: name, message: "The widget icon must target an SVG file in the package."})
    }
    if(layoutPreviewPath && !await fileExists(directory, layoutPreviewPath)) {
      delete member.layoutPreviewUrl
      warnings.push({code: "missing-export", path: layoutPreviewPath, message: `Layout preview is missing: ${layoutPreviewPath}`})
    }
    else if(member.editingConfig?.layout?.preview && !layoutPreviewPath) {
      warnings.push({code: "invalid-export", path: member.exportName, message: "The layout preview must target an exported SVG file in the package."})
    }
    members.push(member)
  }
  if(!members.length) warnings.push({code: "missing-bundle", message: "The package does not contain a usable widget or snippet bundle yet."})
  const tests = await Promise.all(contents.tests.map(async test => ({
    name: test.name,
    scriptUrl: urlFor(test.scriptPath),
    ...(test.inferredStylePath && await fileExists(directory, test.inferredStylePath) ? {styleUrl: urlFor(test.inferredStylePath)} : {}),
  })))
  const globalConfig = editingConfig["."] ?? {}
  const authors = [manifest.author, ...(manifest.contributors ?? [])].map(personLabel).filter((value): value is string => Boolean(value))
  const pkg: WebWriterPackage = {
    name: manifest.name,
    version: manifest.version,
    label: localizedText(globalConfig.label, locale) ?? packageNameLabel(manifest.name),
    description: localizedText(globalConfig.description, locale) ?? manifest.description,
    iconUrl,
    ...(Object.keys(previewUrls).length ? {previewUrls} : {}),
    authors: [...new Set(authors)],
    license: manifest.license,
    keywords: packageKeywords(manifest, editingConfig, elements),
    links: {homepage: manifest.homepage, repository: repositoryUrl(manifest.repository)},
    members,
    scripts: [...new Set(members.flatMap(member => member.scriptUrl ? [member.scriptUrl] : []))],
    styles: [...new Set(members.flatMap(member => member.styleUrl ? [member.styleUrl] : []))],
    ...(contents.migrationPath && await fileExists(directory, contents.migrationPath) ? {migrationUrl: urlFor(contents.migrationPath)} : {}),
    ...(tests.length ? {tests} : {}),
    editingConfig,
    manifest: {...manifest},
  }
  return {package: pkg, warnings}
}
