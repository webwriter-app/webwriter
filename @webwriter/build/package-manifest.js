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
