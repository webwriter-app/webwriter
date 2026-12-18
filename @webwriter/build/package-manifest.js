/** Resolves the browser-facing target of a conditional package export. */
export function resolvePackageExport(target) {
  if(typeof target === "string") return target
  if(!target || typeof target !== "object") return
  for(const condition of ["browser", "import", "default"]) {
    const resolved = resolvePackageExport(target[condition])
    if(resolved) return resolved
  }
}

/** A package manifest's explicit custom elements file takes precedence over its export. */
export function resolveCustomElementsManifestPath(manifest) {
  const explicit = typeof manifest?.customElements === "string" && manifest.customElements.trim()
  return explicit || resolvePackageExport(manifest?.exports?.["./custom-elements.json"])
}

/** The subpath without a wildcard or file extension. This lets several exports
 * for one member address a single entry in the editing config. */
export function editingConfigKey(name) {
  if(name === ".") return name
  const path = name.startsWith("./") ? name : `./${name.replace(/^\/+/, "")}`
  return path.replace(/\.\*$/, "").replace(/\.(?:html?|m?js|css|ts)$/i, "")
}

const isRecord = value => Boolean(value) && typeof value === "object" && !Array.isArray(value)

function mergeConfigValue(base, override) {
  if(!isRecord(base) || !isRecord(override)) return override ?? base
  const entries = Object.entries(override).map(([key, value]) => [
    key, Object.hasOwn(base, key) ? mergeConfigValue(base[key], value) : value,
  ])
  return {...base, ...Object.fromEntries(entries)}
}

/** Merges entries that address the same member in their original order. */
export function normalizeEditingConfig(config) {
  const result = {}
  for(const [key, value] of Object.entries(isRecord(config) ? config : {})) {
    const normalized = editingConfigKey(key)
    result[normalized] = Object.hasOwn(result, normalized) ? mergeConfigValue(result[normalized], value) : value
  }
  return result
}

/** Merges external and inline editing config, with inline values taking precedence. */
export function mergeEditingConfig(external, inline) {
  return mergeConfigValue(normalizeEditingConfig(external), normalizeEditingConfig(inline))
}

/** Match script and wildcard exports exactly as the package loader does. */
export function packageScriptPath(target) {
  if(target?.endsWith(".*")) return target.slice(0, -1) + "js"
  if(/\.(?:m?js|ts)$/i.test(target)) return target
}

const list = value => Array.isArray(value) ? value : []
const named = value => typeof value === "string" && value.trim().length > 0

/** Resolve badges without running the package or changing its npm discovery keywords. */
export function packageKeywords(manifest, editingConfig = normalizeEditingConfig(manifest.editingConfig), elements) {
  const generated = new Set()
  const tags = new Set()
  for(const [name, target] of Object.entries(manifest.exports ?? {})) {
    if(!packageScriptPath(resolvePackageExport(target))) continue
    if(name.startsWith("./tests/")) generated.add("widget-testable")
    if(!name.startsWith("./widgets/") || name.endsWith(".icon.svg")) continue
    const key = editingConfigKey(name)
    tags.add(key.split("/").at(-1))
    const config = editingConfig[key]
    if(config?.sharedData === true) generated.add("widget-shareable")
    const children = typeof config?.content === "string" && config.content.match(/[a-z_][\w-]*/gi)
    if(children && children.some(child => child !== "script")) generated.add("widget-has-content")
  }
  for(const module of list(elements?.modules)) {
    for(const declaration of list(module?.declarations)) {
      if(!tags.has(declaration?.tagName)) continue
      const fields = list(declaration.members).filter(field => field?.kind === "field" && !field.static
        && (!field.privacy || field.privacy === "public")
        && (field.default === undefined || typeof field.default === "string" && !/^\s*(\{\s*\}|null|undefined)\s*$/.test(field.default)))
      const settings = list(declaration.mixins).some(mixin => mixin?.name === "Settings" && mixin.package === "@webwriter/lit/settings")
      if(settings || fields.some(field => field.name === "options")) generated.add("widget-configurable")
      if(list(declaration.signals).some(signal => named(signal?.name)) || list(declaration.effects).some(effect => named(effect?.attribute))
        || fields.some(field => field.name === "signals" || field.name === "effects")) generated.add("widget-reactive")
    }
  }
  // Tests and sharing require a corresponding export or config. Other capabilities
  // can be implemented without machine-readable declarations, e.g. a content slot.
  const keywords = list(manifest.keywords).filter(keyword => typeof keyword === "string"
    && !/^widget-(testable|shareable)$/i.test(keyword))
  for(const keyword of keywords) generated.delete(keyword.toLowerCase())
  return [...keywords, ...generated]
}
