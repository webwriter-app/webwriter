export function resolvePackageExport(target: unknown): string | undefined
export function resolveCustomElementsManifestPath(manifest?: {
  customElements?: unknown
  exports?: Record<string, unknown>
}): string | undefined
export function editingConfigKey(name: string): string
export function packageScriptPath(target?: string): string | undefined
export function packageKeywords(
  manifest: {keywords?: string[], exports?: Record<string, unknown>, editingConfig?: Record<string, unknown>},
  editingConfig?: Record<string, unknown>,
  elements?: unknown,
): string[]
export function normalizeEditingConfig<Entry>(config: Record<string, Entry> | undefined): Record<string, Entry>
export function mergeEditingConfig<Entry>(
  external: Record<string, Entry> | undefined,
  inline: Record<string, Entry> | undefined,
): Record<string, Entry>
